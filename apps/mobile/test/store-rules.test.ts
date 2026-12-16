import { describe, expect, test } from "bun:test";
import { lookUpStep } from "../src/features/auth/human-check";
import { saysWhereToPay, webPathOpens } from "../src/lib/store-rules";

describe("what the iPhone app leaves out for the App Store", () => {
  test("where the plan is paid is said only off iOS, and only to who may pay", () => {
    expect(saysWhereToPay(true, "android")).toBe(true);
    expect(saysWhereToPay(false, "android")).toBe(false);
    expect(saysWhereToPay(true, "ios")).toBe(false);
  });

  test("public registration follows server permission, independently of the phone billing rules", () => {
    const fresh = { account: false, password: false, providers: [], canSignUp: true } as const;
    expect(lookUpStep({ ...fresh, providers: [] }, false)).toBe("name");
    expect(lookUpStep({ ...fresh, providers: [], canSignUp: false }, false)).toBe("closed");
    const known = { account: true, password: true, providers: [], canSignUp: false } as never;
    expect(lookUpStep(known, false)).toBe("password");
  });

  test("only the plan's page stays closed on iOS", () => {
    expect(webPathOpens("/org/o1/settings/billing", "ios")).toBe(false);
    expect(webPathOpens("/org/o1/settings/billing?paid=1", "ios")).toBe(false);
    expect(webPathOpens("/org/o1/settings/billing", "android")).toBe(true);
    expect(webPathOpens("/org/o1/settings/roles", "ios")).toBe(true);
  });
});
