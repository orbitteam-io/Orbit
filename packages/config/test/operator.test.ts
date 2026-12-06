import { describe, expect, test } from "bun:test";
import { boot, type Env, logged, long, MASK, refuses } from "./support";

const FULL = long("o");
const READ = long("r");
const REVEAL = long("v");

describe("operator API tokens", () => {
  test("the read-only token is optional, masked, and only beside a different full token", () => {
    expect(boot({ OPERATOR_API_TOKEN: FULL }).OPERATOR_API_READ_TOKEN).toBeUndefined();
    const both = { OPERATOR_API_TOKEN: FULL, OPERATOR_API_READ_TOKEN: READ };
    expect(boot(both).OPERATOR_API_READ_TOKEN).toBe(READ);
    expect(logged(both, "OPERATOR_API_READ_TOKEN")).toBe(MASK);
    refuses(
      { OPERATOR_API_TOKEN: FULL, OPERATOR_API_READ_TOKEN: FULL },
      /OPERATOR_API_READ_TOKEN must differ from OPERATOR_API_TOKEN/,
    );
    refuses({ OPERATOR_API_READ_TOKEN: READ }, /OPERATOR_API_READ_TOKEN needs OPERATOR_API_TOKEN/);
    refuses(
      { OPERATOR_API_TOKEN: FULL, OPERATOR_API_READ_TOKEN: "short" },
      /OPERATOR_API_READ_TOKEN: must be at least 32 characters/,
    );
  });

  test("the reveal token is optional, masked, needs the full token and repeats neither other token", () => {
    const pair = { OPERATOR_API_TOKEN: FULL, OPERATOR_API_READ_TOKEN: READ };
    expect(boot(pair).OPERATOR_API_REVEAL_TOKEN).toBeUndefined();
    const three = { ...pair, OPERATOR_API_REVEAL_TOKEN: REVEAL };
    expect(boot(three).OPERATOR_API_REVEAL_TOKEN).toBe(REVEAL);
    expect(logged(three, "OPERATOR_API_REVEAL_TOKEN")).toBe(MASK);
    refuses(
      { ...pair, OPERATOR_API_REVEAL_TOKEN: FULL },
      /OPERATOR_API_REVEAL_TOKEN must differ from OPERATOR_API_TOKEN/,
    );
    refuses(
      { ...pair, OPERATOR_API_REVEAL_TOKEN: READ },
      /OPERATOR_API_REVEAL_TOKEN must differ from OPERATOR_API_READ_TOKEN/,
    );
    refuses({ OPERATOR_API_REVEAL_TOKEN: REVEAL }, /OPERATOR_API_REVEAL_TOKEN needs OPERATOR_API_TOKEN/);
    refuses(
      { ...pair, OPERATOR_API_REVEAL_TOKEN: "short" },
      /OPERATOR_API_REVEAL_TOKEN: must be at least 32 characters/,
    );
  });
});

describe("features served through the operator API", () => {
  test("outside provisioning is off by default and needs the operator API", () => {
    expect(boot().MACHINE_PROVISIONING).toBe("off");
    refuses({ MACHINE_PROVISIONING: "external" }, /OPERATOR_API_TOKEN/);
    const outside = { MACHINE_PROVISIONING: "external", OPERATOR_API_TOKEN: long("t") };
    expect(boot(outside).MACHINE_PROVISIONING).toBe("external");
    // With outside provisioning the server keeps no computer of its own.
    refuses({ ...outside, HOST_COMPUTER_TOKEN: long("h") }, /HOST_COMPUTER_TOKEN/);
    expect(boot({ HOST_COMPUTER_TOKEN: long("h") }).HOST_COMPUTER_TOKEN).toBe(long("h"));
  });

  test("session screening is off by default and is read only through the operator API", () => {
    expect(boot().SESSION_SCREENING).toBe(false);
    refuses({ SESSION_SCREENING: "true" }, /SESSION_SCREENING needs OPERATOR_API_TOKEN/);
    expect(boot({ SESSION_SCREENING: "true", OPERATOR_API_TOKEN: long("t") }).SESSION_SCREENING).toBe(true);
  });
});

describe("chat surface bridge", () => {
  const TOKEN = long("b");
  const BRIDGE = {
    SURFACE_BRIDGE_TOKEN: TOKEN,
    SURFACE_NAME: "Example Chat",
    SURFACE_OPEN_URL: "https://chat.example.com/open?text={text}",
  };

  test("on with its three settings; the allow list is trimmed and lower-cased; the token is masked", () => {
    expect(boot().SURFACE_BRIDGE_TOKEN).toBeUndefined();
    const on = { ...BRIDGE, SURFACE_ONLY: " A@Example.com, b@example.com ," };
    expect(boot(on).SURFACE_ONLY).toEqual(["a@example.com", "b@example.com"]);
    expect(logged(on, "SURFACE_BRIDGE_TOKEN")).toBe(MASK);
  });

  test("the token needs a name and an address, and those need the token", () => {
    refuses({ SURFACE_BRIDGE_TOKEN: TOKEN }, /SURFACE_BRIDGE_TOKEN needs SURFACE_NAME and SURFACE_OPEN_URL/);
    refuses({ ...BRIDGE, SURFACE_NAME: "" }, /needs SURFACE_NAME/);
    const alones: Env[] = [
      { SURFACE_NAME: "Example Chat" },
      { SURFACE_OPEN_URL: BRIDGE.SURFACE_OPEN_URL },
      { SURFACE_ONLY: "a@example.com" },
    ];
    for (const alone of alones) refuses(alone, /need SURFACE_BRIDGE_TOKEN/);
  });

  test("the token is none of the operator's", () => {
    refuses({ ...BRIDGE, OPERATOR_API_TOKEN: TOKEN }, /SURFACE_BRIDGE_TOKEN must differ/);
    refuses(
      { ...BRIDGE, OPERATOR_API_TOKEN: FULL, OPERATOR_API_READ_TOKEN: TOKEN },
      /SURFACE_BRIDGE_TOKEN must differ/,
    );
    refuses(
      { ...BRIDGE, OPERATOR_API_TOKEN: FULL, OPERATOR_API_REVEAL_TOKEN: TOKEN },
      /SURFACE_BRIDGE_TOKEN must differ from OPERATOR_API_REVEAL_TOKEN/,
    );
  });

  test.each([
    "https://chat.example.com/open",
    "https://chat.example.com/{text}?text={text}",
    "http://chat.example.com/open?text={text}",
  ])("open address %p is refused", (url) => refuses({ ...BRIDGE, SURFACE_OPEN_URL: url }, /SURFACE_OPEN_URL/));

  test("a short token or a list entry that is no address is refused", () => {
    refuses({ ...BRIDGE, SURFACE_BRIDGE_TOKEN: "short" }, /SURFACE_BRIDGE_TOKEN: must be at least 32 characters/);
    refuses({ ...BRIDGE, SURFACE_ONLY: "not-an-email" }, /SURFACE_ONLY/);
  });
});
