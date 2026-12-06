import { describe, expect, test } from "bun:test";
import { envVars } from "../src/index";
import { parsePemKey } from "../src/pem";
import { boot, logged, MASK, refuses } from "./support";

describe("secrets in the startup log", () => {
  test("credentials are masked and plain settings shown", () => {
    const set = { GITHUB_CLIENT_SECRET: "gh", SMTP_URL: "smtps://u:p@smtp.example.com" };
    for (const key of ["DATABASE_URL", "ORBIT_SECRET", "GITHUB_CLIENT_SECRET", "SMTP_URL"] as const)
      expect(logged(set, key)).toBe(MASK);
    expect(logged(set, "PORT")).toBe(3000);
  });

  test("every variable whose name says secret, and the database address, is declared secret", () => {
    const named = Object.entries(envVars).filter(([name]) => /SECRET|DATABASE_URL/.test(name));
    expect(named.length).toBeGreaterThan(0);
    for (const [name, def] of named)
      expect({ name, secret: (def as { secret?: boolean }).secret }).toEqual({ name, secret: true });
  });
});

test(".env.example matches the schema", () => {
  const run = Bun.spawnSync(["bun", `${import.meta.dir}/../scripts/generate-docs.ts`, "--check"]);
  expect(run.stderr.toString()).toBe("");
  expect(run.exitCode).toBe(0);
});

describe("GitHub App private key", () => {
  const PEM = "-----BEGIN RSA PRIVATE KEY-----\nMIIEabc\ndef==\n-----END RSA PRIVATE KEY-----";

  test.each([
    ["the PEM file", `${PEM}\n`],
    ["the PEM with escaped newlines", PEM.replace(/\n/g, "\\n")],
    ["base64 of the PEM file", Buffer.from(`${PEM}\n`).toString("base64")],
  ])("reads %s", (_form, value) => expect(parsePemKey(value)).toBe(PEM));

  test("the setting holds the PEM itself", () => {
    expect(boot({ GITHUB_APP_PRIVATE_KEY: Buffer.from(PEM).toString("base64") }).GITHUB_APP_PRIVATE_KEY).toBe(PEM);
  });

  test("anything else is refused with a message that says what to paste", () => {
    expect(() => parsePemKey("not-a-key")).toThrow("base64 of the PEM file");
    refuses({ GITHUB_APP_PRIVATE_KEY: "not-a-key" }, "GITHUB_APP_PRIVATE_KEY");
  });
});
