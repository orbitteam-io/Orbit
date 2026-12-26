import { expect, test } from "bun:test";
import { signInEndedTopic } from "../src/sign-ins";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

test("only another session of the signed-in person can be ended", async () => {
  const t = await createTestServer();
  try {
    const current = browser(t);
    const other = browser(t);
    const list = "/api/app/me/sign-ins";
    const me = "/api/app/me";
    expect((await current(list)).status).toBe(401);
    await signUp(current, "one@example.com");
    const { orgId } = await seedOrg(current);
    const stranger = await joinByInvitation(t, current, orgId, "two@example.com");
    expect(
      (
        await other("/api/auth/sign-in/email", {
          json: { email: "one@example.com", password: "correct horse battery" },
        })
      ).status,
    ).toBe(200);
    expect((await other(me)).status).toBe(200);
    const rows = (await (await current(list)).json()) as { id: string; current: boolean }[];
    expect(rows).toHaveLength(2);
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(["current", "device", "id", "signedInAt"]);
    const own = list + "/" + rows.find((r) => r.current)?.id;
    const id = rows.find((r) => !r.current)?.id;
    if (!id) throw new Error("missing second sign-in");
    const target = list + "/" + id;
    const notifications: boolean[] = [];
    const off = t.adapters.pubsub.subscribe(signInEndedTopic(id), (event) => {
      notifications.push(
        event.type === "session.revoked" &&
          typeof event.userId === "string" &&
          Object.keys(event).sort().join(",") === "type,userId",
      );
    });
    expect((await stranger(target, { method: "DELETE" })).status).toBe(404);
    expect((await current(own, { method: "DELETE" })).status).toBe(404);
    expect(notifications).toHaveLength(0);
    const revoke = () => current(target, { method: "DELETE" });
    const results = await Promise.all([revoke(), revoke()]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 404]);
    expect((await current(target, { method: "DELETE" })).status).toBe(404);
    off();
    expect(notifications).toEqual([true]);
    expect((await other(me)).status).toBe(401);
    expect((await current(me)).status).toBe(200);
    expect((await stranger(me)).status).toBe(200);
  } finally {
    await t.close();
  }
});
