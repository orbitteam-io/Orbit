import { describe, expect, test } from "bun:test";
import { mcpCallerIdentity, referralsLinkSecret } from "../src/index";
import { boot, logged, long, MASK, refuses } from "./support";

describe("Orbit's own hosts", () => {
  test("get the legal links on their own; other hosts get none", () => {
    const app = boot({ PUBLIC_URL: "https://app.orbitteam.io" });
    expect([app.TERMS_URL, app.PRIVACY_URL]).toEqual([
      "https://app.orbitteam.io/terms",
      "https://app.orbitteam.io/privacy",
    ]);
    expect(boot({ PUBLIC_URL: "https://orbitteam.io" }).TERMS_URL).toBe("https://orbitteam.io/terms");
    const other = boot({ PUBLIC_URL: "https://chat.example.com" });
    expect([other.TERMS_URL, other.PRIVACY_URL]).toEqual([undefined, undefined]);
  });

  test("send mail from ping@orbitteam.io unless a sender is set; other hosts leave it unset", () => {
    for (const PUBLIC_URL of ["https://app.orbitteam.io", "https://orbitteam.io"])
      expect(boot({ PUBLIC_URL }).EMAIL_FROM).toBe("Orbit <ping@orbitteam.io>");
    expect(boot({ PUBLIC_URL: "https://app.orbitteam.io", EMAIL_FROM: "ops@orbitteam.io" }).EMAIL_FROM).toBe(
      "ops@orbitteam.io",
    );
    // Elsewhere the mailer derives ping@ from PUBLIC_URL's host.
    expect(boot({ PUBLIC_URL: "https://chat.example.com" }).EMAIL_FROM).toBeUndefined();
  });
});

describe("MCP caller identity", () => {
  const SECRET = long("s");
  const PADDED = `${long("p", 30)}==`;

  test("unset or empty means no host; pairs keep their order; the value is masked", () => {
    expect(boot().MCP_CALLER_IDENTITY).toBeUndefined();
    expect(mcpCallerIdentity(boot({ MCP_CALLER_IDENTITY: "" })).size).toBe(0);
    const value = `tools.example.com=${SECRET},mcp.example.org=${PADDED}`;
    expect([...mcpCallerIdentity(boot({ MCP_CALLER_IDENTITY: value }))]).toEqual([
      ["tools.example.com", SECRET],
      ["mcp.example.org", PADDED],
    ]);
    expect(logged({ MCP_CALLER_IDENTITY: value }, "MCP_CALLER_IDENTITY")).toBe(MASK);
  });

  test.each([
    ["a secret one short", `tools.example.com=${long("s", 31)}`],
    ["capitals in the host", `Tools.example.com=${SECRET}`],
    ["a scheme", `https://tools.example.com=${SECRET}`],
    ["a port", `tools.example.com:8443=${SECRET}`],
    ["a path", `tools.example.com/mcp=${SECRET}`],
    ["a trailing dot", `tools.example.com.=${SECRET}`],
    ["a space after the comma", `tools.example.com=${SECRET}, mcp.example.org=${SECRET}`],
    ["a trailing comma", `tools.example.com=${SECRET},`],
    ["a host alone", "tools.example.com"],
    ["a secret alone", SECRET],
  ])("refused: %s", (_why, value) =>
    refuses({ MCP_CALLER_IDENTITY: value }, /MCP_CALLER_IDENTITY: must be host=secret pairs/),
  );

  test("a host named twice is refused without the refusal quoting the secret", () => {
    const repeated = { MCP_CALLER_IDENTITY: `tools.example.com=${SECRET},tools.example.com=${PADDED}` };
    refuses(repeated, /MCP_CALLER_IDENTITY: names a host more than once/);
    let message = "";
    try {
      boot(repeated);
    } catch (error) {
      message = String(error);
    }
    expect(message).not.toContain(SECRET);
  });
});

describe("billing and referrals", () => {
  const LINK = long("b");
  const BILLING = { BILLING_URL: "https://billing.example.com", BILLING_LINK_SECRET: LINK };

  test("billing is off by default and its address and secret come as a pair", () => {
    const c = boot();
    expect([c.BILLING_URL, c.BILLING_LINK_SECRET, c.BILLING_HOLD_NEW_WORKSPACES]).toEqual([
      undefined,
      undefined,
      false,
    ]);
    expect(boot(BILLING).BILLING_URL).toBe("https://billing.example.com");
    expect(logged(BILLING, "BILLING_LINK_SECRET")).toBe(MASK);
    refuses({ BILLING_URL: BILLING.BILLING_URL }, /set both or neither/);
    refuses({ BILLING_LINK_SECRET: LINK }, /set both or neither/);
    refuses({ ...BILLING, BILLING_URL: "http://billing.example.com" }, /BILLING_URL/);
    refuses({ ...BILLING, BILLING_LINK_SECRET: "short" }, /BILLING_LINK_SECRET/);
  });

  test("holding new workspaces needs billing and the operator API", () => {
    const hold = { ...BILLING, BILLING_HOLD_NEW_WORKSPACES: "true" };
    refuses(hold, /OPERATOR_API_TOKEN/);
    refuses({ BILLING_HOLD_NEW_WORKSPACES: "true", OPERATOR_API_TOKEN: long("o") }, /BILLING_HOLD_NEW_WORKSPACES/);
    expect(boot({ ...hold, OPERATOR_API_TOKEN: long("o") }).BILLING_HOLD_NEW_WORKSPACES).toBe(true);
  });

  test("referrals sign with their own secret, else the billing link's, over https only", () => {
    expect(boot().REFERRALS_URL).toBeUndefined();
    const borrowed = boot({ ...BILLING, REFERRALS_URL: "https://refer.example.com" });
    expect(borrowed.REFERRALS_URL).toBe("https://refer.example.com");
    expect(referralsLinkSecret(borrowed)).toBe(LINK);
    const own = { REFERRALS_URL: "https://refer.example.com", REFERRALS_LINK_SECRET: long("r") };
    expect(referralsLinkSecret(boot(own))).toBe(long("r"));
    // Its own secret wins beside the billing link's.
    expect(referralsLinkSecret(boot({ ...BILLING, ...own }))).toBe(long("r"));
    expect(logged(own, "REFERRALS_LINK_SECRET")).toBe(MASK);
    refuses({ ...own, REFERRALS_LINK_SECRET: "short" }, /REFERRALS_LINK_SECRET/);
    refuses({ REFERRALS_URL: "https://refer.example.com" }, /REFERRALS_URL needs REFERRALS_LINK_SECRET/);
    refuses({ ...BILLING, REFERRALS_URL: "http://refer.example.com" }, /REFERRALS_URL/);
  });
});

describe("reports and checks", () => {
  test("the usage report stays off unless TELEMETRY reads as on", () => {
    expect(boot().TELEMETRY).toBe("off");
    expect(boot().TELEMETRY_URL).toBe("https://telemetry.orbitteam.io/v1/report");
    for (const [word, read] of [
      ["off", "off"],
      ["false", "off"],
      ["on", "on"],
    ] as const)
      expect(boot({ TELEMETRY: word }).TELEMETRY).toBe(read);
    refuses({ TELEMETRY: "sometimes" }, /TELEMETRY/);
    expect(boot().INSTALL_MODE).toBeUndefined();
    refuses({ INSTALL_MODE: "kubernetes" }, /INSTALL_MODE/);
  });

  test("the bot check needs both of its keys, and without them there is none", () => {
    const c = boot();
    expect([c.TURNSTILE_SITE_KEY, c.TURNSTILE_SECRET_KEY]).toEqual([undefined, undefined]);
    const keys = {
      TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
      TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
    };
    expect(boot(keys).TURNSTILE_SITE_KEY).toBe(keys.TURNSTILE_SITE_KEY);
    expect(logged(keys, "TURNSTILE_SECRET_KEY")).toBe(MASK);
    refuses({ TURNSTILE_SITE_KEY: keys.TURNSTILE_SITE_KEY }, /go together/);
    refuses({ TURNSTILE_SECRET_KEY: keys.TURNSTILE_SECRET_KEY }, /go together/);
  });

  test("the operations report goes to one address or several, each a real address", () => {
    expect(boot().OPS_REPORT_EMAIL).toBeUndefined();
    expect(boot({ OPS_REPORT_EMAIL: " ops@example.com, ana@example.com ," }).OPS_REPORT_EMAIL).toEqual([
      "ops@example.com",
      "ana@example.com",
    ]);
    refuses({ OPS_REPORT_EMAIL: "ops@example.com, not an address" }, /OPS_REPORT_EMAIL/);
  });
});
