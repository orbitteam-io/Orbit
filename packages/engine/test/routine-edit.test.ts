import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import {
  createAgent,
  createRoutine,
  deleteRoutine,
  drainOutbox,
  duplicateRoutine,
  ForbiddenError,
  fireDueRoutines,
  listRoutineRuns,
  listRoutines,
  NotFoundError,
  runRoutineNow,
  updateRoutine,
  ValidationError,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { fire, messagesIn } from "./routine-fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const deps = () => ({ db: f.db, pubsub: f.pubsub, context: f.context });
const daily = () =>
  createRoutine(deps(), f.owner.id, f.org.id, {
    name: "Resumo",
    agentId: f.agent.id,
    prompt: "Resuma o dia.",
    target: { type: "channel", channelId: f.general.id },
    trigger: { type: "schedule", phrase: "todo dia às 9h", timezone: "UTC" },
  });

describe("editing routines", () => {
  test("a new schedule is parsed again and nextRunAt follows; fields change; audited", async () => {
    f = await setup({ reply: () => ({ chunks: ["ok"] }) });
    const routine = await daily();
    expect(routine.nextRunAt?.endsWith("T09:00:00.000Z")).toBe(true);

    const edited = await updateRoutine(deps(), f.owner.id, f.org.id, routine.id, {
      name: "Resumo da tarde",
      prompt: "Resuma a tarde.",
      trigger: { type: "schedule", phrase: "todo dia às 18h", timezone: "America/Sao_Paulo" },
    });
    expect(edited).toMatchObject({
      name: "Resumo da tarde",
      prompt: "Resuma a tarde.",
      trigger: { type: "schedule", cron: "0 18 * * *", timezone: "America/Sao_Paulo" },
    });
    expect(edited.nextRunAt?.endsWith("T21:00:00.000Z")).toBe(true); // 18:00 in São Paulo

    // Pausing clears the next run; resuming computes it again.
    expect((await updateRoutine(deps(), f.owner.id, f.org.id, routine.id, { active: false })).nextRunAt).toBeNull();
    expect((await updateRoutine(deps(), f.owner.id, f.org.id, routine.id, { active: true })).nextRunAt).not.toBeNull();

    // A one-off in the future; one in the past is refused.
    const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const once = await updateRoutine(deps(), f.owner.id, f.org.id, routine.id, { trigger: { type: "once", at } });
    expect(once.trigger.type).toBe("once");
    expect(once.nextRunAt).toBe(new Date(at).toISOString());
    await expect(
      updateRoutine(deps(), f.owner.id, f.org.id, routine.id, {
        trigger: { type: "once", at: new Date(Date.now() - 60_000).toISOString() },
      }),
    ).rejects.toBeInstanceOf(ValidationError);
    await expect(
      updateRoutine(deps(), f.owner.id, f.org.id, routine.id, {
        trigger: { type: "schedule", phrase: "todo dia às 9h", timezone: "Mars/Olympus" },
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    const [audit] = await f.db
      .select()
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.orgId, f.org.id), eq(schema.auditLog.action, "routine.updated")));
    expect(audit?.details).toMatchObject({
      before: { name: "Resumo", cron: "0 9 * * *" },
      after: { name: "Resumo da tarde", cron: "0 18 * * *" },
    });
  });

  test("who may edit: the creator, admins, the agent's owner; a new agent must be one they manage and talk to", async () => {
    f = await setup();
    const routine = await daily();
    const bianca = await addMember(f.db, f.org.id, "member", "bianca");
    await expect(updateRoutine(deps(), bianca.id, f.org.id, routine.id, { name: "x" })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(deleteRoutine(deps(), bianca.id, f.org.id, routine.id)).rejects.toBeInstanceOf(ForbiddenError);
    // bianca owns the agent now: she may edit.
    await f.db.update(schema.agents).set({ ownerUserId: bianca.id }).where(eq(schema.agents.id, f.agent.id));
    expect((await updateRoutine(deps(), bianca.id, f.org.id, routine.id, { name: "Dela" })).name).toBe("Dela");
    // …but not move it to an agent she doesn't manage.
    const other = await createAgent(
      f.db,
      f.owner.id,
      f.org.id,
      { name: "Ops", handle: "ops" },
      { model: "claude-sonnet-5-5" },
    );
    await expect(updateRoutine(deps(), bianca.id, f.org.id, routine.id, { agentId: other.id })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    // The admin may, if the new agent is in the target channel.
    await expect(updateRoutine(deps(), f.owner.id, f.org.id, routine.id, { agentId: other.id })).rejects.toBeInstanceOf(
      ValidationError,
    );
  });

  test("delete stops firing and keeps the history; duplicate makes a paused copy", async () => {
    f = await setup({ reply: () => ({ chunks: ["ok"] }) });
    const routine = await daily();
    await runRoutineNow(deps(), f.owner.id, f.org.id, routine.id);
    await drainOutbox(f.db, f.handlers);
    expect(await listRoutineRuns(f.db, f.owner.id, f.org.id, routine.id)).toHaveLength(1);

    const copy = await duplicateRoutine(deps(), f.owner.id, f.org.id, routine.id);
    expect(copy).toMatchObject({ name: "Resumo (copy)", active: false, nextRunAt: null, prompt: "Resuma o dia." });
    // The app names the copy in the person's language.
    const named = await duplicateRoutine(deps(), f.owner.id, f.org.id, routine.id, { name: "Resumo (cópia)" });
    expect(named.name).toBe("Resumo (cópia)");
    await deleteRoutine(deps(), f.owner.id, f.org.id, named.id);
    expect(copy.id).not.toBe(routine.id);

    await deleteRoutine(deps(), f.owner.id, f.org.id, routine.id);
    expect((await listRoutines(f.db, f.owner.id, f.org.id)).map((r) => r.id)).toEqual([copy.id]);
    // Even overdue, it never fires again; its runs stay.
    await f.db
      .update(schema.routines)
      .set({ nextRunAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.routines.id, routine.id));
    expect(await fireDueRoutines(deps())).toBe(0);
    expect(await listRoutineRuns(f.db, f.owner.id, f.org.id, routine.id)).toHaveLength(1);
    await expect(updateRoutine(deps(), f.owner.id, f.org.id, routine.id, { name: "x" })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(runRoutineNow(deps(), f.owner.id, f.org.id, routine.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});

test("channel preflight checks permissions, skips unchanged slots and notices new activity after a script change", async () => {
  f = await setup();
  const r = await daily();
  const other = await addMember(f.db, f.org.id, "member", "bianca");
  const set = (preflight: "new(channel.messages)" | "new(channel.posts)" | null, who = f.owner.id) =>
    updateRoutine(deps(), who, f.org.id, r.id, { preflight });
  await expect(set("new(channel.posts)", other.id)).rejects.toBeInstanceOf(ForbiddenError);
  expect((await set("new(channel.posts)")).preflight).toBe("new(channel.posts)");
  const before = await messagesIn(f, f.general.id);
  const calls = f.provider.calls.length;
  const slot = Date.now();
  const first = await fire(f, r.id, new Date(slot), "schedule");
  expect(first).toMatchObject({ status: "skipped", code: "no_new_messages", agentRunId: null });
  expect(await messagesIn(f, f.general.id)).toEqual(before);
  expect(f.provider.calls.length).toBe(calls);
  await f.db.insert(schema.messages).values({
    orgId: f.org.id,
    channelId: f.general.id,
    authorType: "person",
    authorUserId: f.owner.id,
    body: "reply",
    threadId: Bun.randomUUIDv7(),
  });
  expect((await fire(f, r.id, new Date(slot + 1000), "schedule")).code).toBe("no_new_messages");
  expect((await set("new(channel.messages)")).preflight).toBe("new(channel.messages)");
  expect((await fire(f, r.id, new Date(slot + 2000), "schedule")).agentRunId).toBeTruthy();
  expect((await set(null)).preflight).toBeNull();
});

test("preflight handles a database timeout without calling AI, then retries on the next slot", async () => {
  f = await setup();
  const r = await daily();
  await updateRoutine(deps(), f.owner.id, f.org.id, r.id, { preflight: "new(channel.messages)" });
  const before = await messagesIn(f, f.general.id);
  const calls = f.provider.calls.length;
  const slot = Date.now();
  // Simulate PostgreSQL query_canceled at the first statement in the preflight transaction.
  const db = new Proxy(f.db, {
    get(target, key) {
      if (key !== "transaction") return Reflect.get(target, key);
      return (callback: Parameters<typeof target.transaction>[0]) =>
        target.transaction((tx) =>
          callback(
            new Proxy(tx, {
              get(inner, name) {
                if (name === "execute")
                  return async () => {
                    throw Object.assign(new Error("statement timeout"), { code: "57014" });
                  };
                return Reflect.get(inner, name);
              },
            }),
          ),
        );
    },
  });
  const skipped = await fire({ ...f, db }, r.id, new Date(slot), "schedule");
  expect(skipped).toMatchObject({ status: "skipped", code: "preflight_timeout", agentRunId: null });
  expect(await messagesIn(f, f.general.id)).toEqual(before);
  expect(f.provider.calls.length).toBe(calls);
  expect((await fire(f, r.id, new Date(slot + 1000), "schedule")).code).toBe("no_new_messages");
  await updateRoutine(deps(), f.owner.id, f.org.id, r.id, { preflight: null });
  expect((await fire(f, r.id, new Date(slot + 2000), "schedule")).agentRunId).toBeTruthy();
});
