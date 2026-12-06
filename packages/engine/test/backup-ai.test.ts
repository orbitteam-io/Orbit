import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { ProviderError } from "@cyryx-orbit/providers";
import {
  type Brain,
  createJobHandlers,
  drainOutbox,
  type MachineStatus,
  openPersonAgentDm,
  postPersonMessage,
  STAND_IN_LINE,
  updateAgent,
} from "../src";
import { backupThinker } from "../src/run/backup-ai";
import { closeWorlds, world } from "./autonomy/harness";
import { type Fixture, setup } from "./fixtures";

const closing: Fixture[] = [];
afterEach(async () => {
  await closeWorlds();
  for (const fx of closing.splice(0)) await fx.close();
});

const OWN = "claude-sonnet-5-5";
const BACKUP = "claude-haiku-5-5";

/** One agent whose own model is down for good: every call on it fails as an outage, its backup answers. */
async function downWorld() {
  const seen: string[] = [];
  const w = await world({
    agents: ["orion"],
    script: {
      orion: ({ request }) => {
        seen.push(request.model);
        return request.model === BACKUP
          ? { text: "Done, with the backup." }
          : { error: new ProviderError("overloaded", true, 529) };
      },
    },
  });
  return { w, seen };
}

test("an agent whose provider is down past its retries answers with its backup AI, and the reply says so", async () => {
  const { w, seen } = await downWorld();
  const agent = w.agents.orion;
  if (!agent) throw new Error("orion");
  await updateAgent(w.db, w.owner.id, w.org.id, agent.id, { backupModel: BACKUP });
  await w.say("@orion resuma o dia");
  await w.settle();
  for (const _ of [1, 2, 3, 4, 5]) await w.advance(1);
  const [run] = await w.runs("orion");
  expect(run?.status).toBe("done");
  expect(seen).toContain(OWN);
  expect(seen.at(-1)).toBe(BACKUP);
  const posts = await w.posts("orion");
  expect(posts.some((m) => m.body === "Done, with the backup.")).toBe(true);
  // One quiet line under the reply: with what it answered, and why its own couldn't.
  const line = posts.find((m) => (m.meta as { noAi?: { standIn?: unknown } }).noAi?.standIn);
  if (!line) throw new Error("no stand-in line");
  expect((line.meta as { noAi: { standIn: { via: string; why: string } } }).noAi.standIn).toMatchObject({
    why: "cant",
  });
  const fallback = (await w.steps([run?.id ?? ""])).find(
    (s) => (s.data as { brainFallback?: { backup?: string } }).brainFallback?.backup,
  );
  if (!fallback) throw new Error("no fallback step");
  expect((fallback.data as { brainFallback: { backup: string } }).brainFallback.backup).toBe(BACKUP);
});

test("with no backup AI the same outage parks the run as before", async () => {
  const { w, seen } = await downWorld();
  await w.say("@orion resuma o dia");
  await w.settle();
  for (const _ of [1, 2, 3, 4, 5]) await w.advance(1);
  const [run] = await w.runs("orion");
  expect(run?.status).toBe("waiting_input");
  expect(seen).not.toContain(BACKUP);
});

test("the backup is one model on a key of its provider, never Automatic; clearing it clears its key", async () => {
  const { w } = await downWorld();
  const agent = w.agents.orion;
  if (!agent) throw new Error("orion");
  await expect(updateAgent(w.db, w.owner.id, w.org.id, agent.id, { backupModel: "auto" })).rejects.toThrow(
    /not Automatic/,
  );
  await expect(updateAgent(w.db, w.owner.id, w.org.id, agent.id, { backupModel: "no-such-model" })).rejects.toThrow(
    /backupModel must be/,
  );
  await updateAgent(w.db, w.owner.id, w.org.id, agent.id, {
    backupModel: BACKUP,
    backupCredentialId: w.f.credential.id,
  });
  await updateAgent(w.db, w.owner.id, w.org.id, agent.id, { backupModel: null });
  const [row] = await w.db.select().from(schema.agents).where(eq(schema.agents.id, agent.id));
  expect(row?.backupModel).toBeNull();
  expect(row?.backupCredentialId).toBeNull();
});

test("a backup never reads a confidential thread, never stands in for itself and never repeats the failed call", async () => {
  const { w } = await downWorld();
  const agent = w.agents.orion;
  if (!agent) throw new Error("orion");
  const gateway = { hasModelCredential: async () => true };
  const deps = { db: w.db, gateway };
  const withBackup = { ...agent, backupModel: BACKUP };
  expect(await backupThinker(deps, withBackup, agent, { confidential: true })).toBeNull();
  expect(await backupThinker(deps, withBackup, agent, { confidential: false, used: true })).toBeNull();
  expect(await backupThinker(deps, { ...agent, backupModel: OWN }, agent, { confidential: false })).toBeNull();
  expect(await backupThinker(deps, { ...agent, backupModel: null }, agent, { confidential: false })).toBeNull();
  // Without a key for it, nothing stands in.
  const noKey = { db: w.db, gateway: { hasModelCredential: async () => false } };
  expect(await backupThinker(noKey, withBackup, agent, { confidential: false })).toBeNull();
  const ok = await backupThinker(deps, withBackup, agent, { confidential: false });
  expect(ok?.thinker.model).toBe(BACKUP);
  expect(ok?.thinker.brain).toBe("model");
  expect(ok?.via).toBeTruthy();
});

test("an agent on a plan that can't think answers with its backup AI, never its plan's turn, with its line", async () => {
  const fx = await setup();
  closing.push(fx);
  await fx.db
    .update(schema.agents)
    .set({ brain: "claude_code", brainAccountId: null, backupModel: BACKUP })
    .where(eq(schema.agents.id, fx.agent.id));
  const machines = { status: async (id: string) => ({ id, online: true }) as unknown as MachineStatus };
  let turns = 0;
  const brain: Brain = {
    kind: "claude_code",
    async *run() {
      turns++;
      yield { type: "done", text: "from the plan" };
    },
  };
  const handlers = createJobHandlers({ ...fx.jobDeps, brains: { claude_code: () => brain }, machines });
  const dm = await openPersonAgentDm(fx.db, fx.org.id, fx.owner.id, fx.agent.id);
  await postPersonMessage({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, dm.id, { body: "Hi" });
  await drainOutbox(fx.db, handlers);
  const [run] = await fx.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.agentId, fx.agent.id));
  expect(run).toMatchObject({ status: "done", brain: "model" });
  expect(turns).toBe(0);
  expect(fx.provider.calls.at(-1)?.request.model).toBe(BACKUP);
  const said = (await fx.db.select().from(schema.messages).where(eq(schema.messages.channelId, dm.id))).filter(
    (m) => m.meta.bodyCode === STAND_IN_LINE,
  );
  expect(said).toHaveLength(1);
  expect(said[0]?.meta.noAi).toMatchObject({ agentId: fx.agent.id, standIn: { why: "needsComputer" } });
});
