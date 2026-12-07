import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@cyryx-orbit/adapters";
import { eq, schema } from "@cyryx-orbit/db";
import { createAgent } from "../src";
import { followPlanToCloud } from "../src/plan-to-cloud";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/**
 * A plan signed in on the workspace's computer in the cloud takes its owner's agents there, and the computer they leave
 * becomes the one chosen for their work (ADR 0233 addendum of 2026-12-07, the cloud as home).
 */

let f: Fixture;
afterEach(() => f?.close());

const RUNNER = { os: "linux" as const, arch: "x64", version: "0.8.0", protocol: MACHINE_PROTOCOL_VERSION };

async function pair(userId: string, name: string) {
  const { machineId } = await pairMachine({ db: f.db, pubsub: f.pubsub }, userId, f.org.id, {
    name,
    hostname: name,
    ...RUNNER,
    exec: true,
  });
  return machineId;
}

async function account(machineId: string, kind: string, createdBy: string) {
  const [row] = await f.db
    .insert(schema.machineAccounts)
    .values({ id: crypto.randomUUID(), orgId: f.org.id, machineId, kind, label: kind, createdBy, status: "active" })
    .returning();
  if (!row) throw new Error("no account");
  return { id: row.id, kind: row.kind, createdBy };
}

async function agentOn(name: string, ownerId: string, machineId: string, accountId: string) {
  const a = await createAgent(
    f.db,
    ownerId,
    f.org.id,
    { name, handle: name.toLowerCase(), role: "Ops", credentialId: f.credential.id },
    { model: "claude-sonnet-5-5" },
  );
  await f.db
    .update(schema.agents)
    .set({ machineId, brain: "claude_code", brainAccountId: accountId, ownerUserId: ownerId })
    .where(eq(schema.agents.id, a.id));
  return a.id;
}

const homeOf = async (id: string) => (await f.db.select().from(schema.agents).where(eq(schema.agents.id, id)))[0];

test("the owner's agents on their PC's plan move to the cloud on the new sign-in; the PC is chosen for their work", async () => {
  f = await setup();
  const bianca = await addMember(f.db, f.org.id, "member", "bianca");
  const pc = await pair(f.owner.id, "pc");
  const cloud = await pair(f.owner.id, "cloud");
  await f.db.update(schema.machines).set({ kind: "managed" }).where(eq(schema.machines.id, cloud));
  const onPc = await account(pc, "claude_code", f.owner.id);
  const codexOnPc = await account(pc, "codex", f.owner.id);
  const theirs = await account(pc, "claude_code", bianca.id);
  const signedIn = await account(cloud, "claude_code", f.owner.id);

  const moves = await agentOn("Vega", f.owner.id, pc, onPc.id);
  const withRepo = await agentOn("Lyra", f.owner.id, pc, onPc.id);
  await f.db
    .insert(schema.agentRepositories)
    .values({ orgId: f.org.id, agentId: withRepo, repo: "acme/app", position: 0 });
  const pinned = await agentOn("Nova", f.owner.id, pc, onPc.id);
  await f.db.update(schema.agents).set({ brainAccountPinned: true }).where(eq(schema.agents.id, pinned));
  const otherKind = await agentOn("Cosmo", f.owner.id, pc, codexOnPc.id);
  const someoneElses = await agentOn("Ida", bianca.id, pc, theirs.id);

  const moved = await followPlanToCloud(f.db, f.org.id, cloud, signedIn);

  expect(moved).toEqual([moves]);
  expect(await homeOf(moves)).toMatchObject({ machineId: cloud, brainAccountId: signedIn.id });
  for (const id of [withRepo, pinned, otherKind, someoneElses]) expect((await homeOf(id))?.machineId).toBe(pc);
  const [left] = await f.db.select().from(schema.machines).where(eq(schema.machines.id, pc));
  expect(left?.spillFirst).toBe(true);
});

test("a sign-in on a computer that isn't the workspace's in the cloud moves nothing", async () => {
  f = await setup();
  const pc = await pair(f.owner.id, "pc");
  const other = await pair(f.owner.id, "laptop");
  const onPc = await account(pc, "claude_code", f.owner.id);
  const onLaptop = await account(other, "claude_code", f.owner.id);
  const vega = await agentOn("Vega", f.owner.id, pc, onPc.id);

  expect(await followPlanToCloud(f.db, f.org.id, other, onLaptop)).toEqual([]);
  expect((await homeOf(vega))?.machineId).toBe(pc);
  const [still] = await f.db.select().from(schema.machines).where(eq(schema.machines.id, pc));
  expect(still?.spillFirst).toBe(false);
});
