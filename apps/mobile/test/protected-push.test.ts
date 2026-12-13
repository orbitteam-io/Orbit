import { describe, expect, test } from "bun:test";
import { canOpenProtectedPush, protectedPush } from "../src/lib/protected-push";

const push = { kind: "approval", approvalId: "a1", orgId: "team", user: "owner" };
const session = { user: { id: "owner" }, organizations: [{ id: "team", role: "member" }] };
const here = () => true;
describe("opening a protected notification", () => {
  test("an authenticated owner in the right workspace can review without contact permissions", async () => {
    expect(protectedPush(push)).toBe(true);
    expect(protectedPush({ kind: "device.join_request" })).toBe(true);
    expect(protectedPush({ kind: "dm" })).toBe(false);
    expect(await canOpenProtectedPush(push, async () => session, here)).toBe(true);
  });

  test("no authenticated request starts with the app locked or ambiguous input", async () => {
    let reads = 0;
    const read = async () => {
      reads++;
      return session;
    };
    expect(await canOpenProtectedPush(push, read, () => false)).toBe(false);
    expect(await canOpenProtectedPush({ ...push, orgId: undefined }, read, here)).toBe(false);
    expect(await canOpenProtectedPush({ ...push, approvalId: "a1/../a2" }, read, here)).toBe(false);
    expect(await canOpenProtectedPush({ ...push, kind: "device.access_request" }, read, here)).toBe(false);
    expect(reads).toBe(0);
  });

  test("backgrounding, changed identity, revoked membership, suspension and no network all fail closed", async () => {
    let active = true;
    expect(
      await canOpenProtectedPush(
        push,
        async () => {
          active = false;
          return session;
        },
        () => active,
      ),
    ).toBe(false);
    expect(await canOpenProtectedPush(push, async () => null, here)).toBe(false);
    expect(
      await canOpenProtectedPush(
        push,
        async () => {
          throw new Error("offline");
        },
        here,
      ),
    ).toBe(false);
    expect(await canOpenProtectedPush({ ...push, user: "other" }, async () => session, here)).toBe(false);
    expect(await canOpenProtectedPush({ ...push, orgId: "other" }, async () => session, here)).toBe(false);
    for (const org of [
      { id: "team", role: "owner", onboarding: {} },
      { id: "team", standing: { state: "suspended" } },
    ]) {
      expect(await canOpenProtectedPush(push, async () => ({ ...session, organizations: [org] }), here)).toBe(false);
    }
  });
});
