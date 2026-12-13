import { expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { reviewKeys } from "../src/routes/app/review-inbox";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

test("correlation requires an explicit, fresh, uncut identifier on both channels", () => {
  const at = new Date(2_000_000).toISOString();
  const message = { subject: "[orbit:C-42] status", date: at };
  const hook = { body: JSON.stringify({ orbit_object_id: "C-42" }), at };
  const extract = (event: Record<string, unknown>) => reviewKeys(event, 1_000_000, 2_500_000, "C-");
  expect(
    extract({
      type: "email.received",
      messages: [
        message,
        { ...message, subject: "Fwd: [orbit:C-12] context" },
        { ...message, date: new Date(0).toISOString(), subject: "[orbit:C-18]" },
      ],
    }),
  ).toEqual(["C-42"]);
  expect(extract({ type: "webhook.received", calls: [hook, hook] })).toEqual(["C-42"]);
  expect(
    extract({
      type: "webhook.received",
      calls: [
        { ...hook, cut: true },
        { ...hook, test: true },
        { ...hook, binary: true },
        { ...hook, body: "plain" },
        { ...hook, body: '{"orbit_object_id":"B-10"}' },
      ],
    }),
  ).toEqual([]);
});

test("an owner combines two signed webhook routines without history, duplicate work, or reading an expired source", async () => {
  const t = await createTestServer({ env: { ORBIT_PILOT_FEATURES: "growth" } });
  try {
    const owner = browser(t);
    await signUp(owner, "owner@example.com");
    const { orgId, agentId } = await seedOrg(owner);
    const [membership] = await t.db
      .select()
      .from(schema.organizationMembers)
      .where(eq(schema.organizationMembers.orgId, orgId));
    if (!membership) throw Error("Missing owner");
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    for (const id of ids) {
      await t.db.insert(schema.routines).values({
        id,
        orgId,
        agentId,
        name: "Source",
        prompt: "Review",
        target: { type: "dm" },
        triggerType: "event",
        event: "webhook.received",
        createdByUserId: membership.userId,
      });
      await t.db.insert(schema.routineHooks).values({
        orgId,
        routineId: id,
        keyId: crypto.randomUUID(),
        tokenHash: crypto.randomUUID(),
        secretCiphertext: "fixture",
      });
    }
    const route = `/api/app/organizations/${orgId}/master/growth/inbox`;
    const request = async (json: Record<string, unknown>) => {
      const res = await owner(route, { json });
      if (res.status !== 200) throw new Error(await res.text());
      return (await res.json()) as {
        config: { paused: boolean };
        matched: number;
        version: number;
        waiting: boolean;
        pending: { id: string }[];
      };
    };
    const save = await request({ type: "configure", ids, limit: 5, version: 0, prefix: "C-" });
    expect(save.config.paused).toBe(true);
    const insert = async (key: string) => {
      const at = new Date();
      for (const routineId of ids)
        await t.db.insert(schema.routineRuns).values({
          orgId,
          routineId,
          at,
          trigger: "event",
          status: "reported",
          finishedAt: at,
          event: {
            type: "webhook.received",
            calls: [{ body: JSON.stringify({ orbit_object_id: key }), at: at.toISOString() }],
          },
        });
    };
    await insert("C-1");
    const live = await request({ type: "resume", version: save.version });
    await Bun.sleep(15);
    await insert("C-42");
    const check = await request({ type: "check", version: live.version });
    expect(check.matched).toBe(1);
    expect(check.pending).toHaveLength(0);
    const batch = await request({ type: "collect", version: live.version });
    expect(batch.matched).toBe(1);
    expect(batch.pending).toHaveLength(1);
    expect((await owner(route, { json: { type: "pause", version: live.version } })).status).toBe(409);
    await insert("C-42");
    const repeat = await request({ type: "collect", version: batch.version });
    expect(repeat.matched).toBe(0);
    expect(repeat.pending).toHaveLength(1);
    const dismissed = await request({ type: "dismiss", id: batch.pending[0]?.id });
    expect(dismissed.pending).toHaveLength(0);
    await t.db.update(schema.routineHooks).set({ secretCiphertext: null }).where(eq(schema.routineHooks.orgId, orgId));
    const paused = await request({ type: "collect", version: repeat.version });
    expect(paused.config.paused).toBe(true);
    expect(paused.waiting).toBe(true);
    const stored = await t.db.select().from(schema.orbitRecords);
    expect(JSON.stringify(stored)).not.toContain("C-42");
  } finally {
    await t.close();
  }
}, 90000);
