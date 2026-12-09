import { afterEach, expect, test } from "bun:test";
import { ACCOUNTS_PROTOCOL } from "@cyryx-orbit/adapters";
import { eq, schema } from "@cyryx-orbit/db";
import { setAgentBrain, sharePlanWithOwnAgents } from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

let f: Fixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const PLAN = "0193eeee-0000-7000-8000-0000000000a1";
const ONE_AGENT = "0193eeee-0000-7000-8000-0000000000a2";

test("a plan its owner puts on one agent thinks for their other agents with no AI, never anyone else's", async () => {
  const fx = await setup();
  f = fx;
  const { machineId } = await pairMachine({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, {
    name: "mac",
    protocol: ACCOUNTS_PROTOCOL,
    exec: true,
  });
  await fx.db
    .update(schema.machines)
    .set({ executors: { claude: { version: "2.1.304", loggedIn: true }, detectedAt: new Date().toISOString() } })
    .where(eq(schema.machines.id, machineId));
  const bianca = await addMember(fx.db, fx.org.id, "member", "bianca");
  const make = async (handle: string, values: Partial<typeof schema.agents.$inferInsert> = {}) => {
    const [row] = await fx.db
      .insert(schema.agents)
      .values({
        orgId: fx.org.id,
        name: handle,
        handle,
        model: "claude-sonnet-5-5",
        ownerUserId: fx.owner.id,
        machineId,
        ...values,
      })
      .returning();
    if (!row) throw new Error("no agent");
    return row;
  };
  const none = await make("none");
  const keyed = await make("keyed", { credentialId: fx.agent.credentialId });
  const elsewhere = await make("elsewhere", { machineId: null });
  const theirs = await make("theirs", { ownerUserId: bianca.id });
  await fx.db.update(schema.agents).set({ machineId }).where(eq(schema.agents.id, fx.agent.id));
  await fx.db.insert(schema.machineAccounts).values([
    {
      id: PLAN,
      orgId: fx.org.id,
      machineId,
      kind: "claude_code",
      label: "Claude",
      status: "active",
      shared: true,
      createdBy: fx.owner.id,
    },
    {
      id: ONE_AGENT,
      orgId: fx.org.id,
      machineId,
      kind: "claude_code",
      label: "Solo",
      status: "active",
      shared: false,
      createdBy: fx.owner.id,
    },
  ]);
  // Nothing thinks for an agent with no key and no plan here.
  const deps = { db: fx.db, gateway: { hasModelCredential: async () => false }, machines: null };
  const brainOf = async (id: string) =>
    (await fx.db.select().from(schema.agents).where(eq(schema.agents.id, id)))[0]?.brainAccountId ?? null;

  // A login made for one agent stays with it.
  await setAgentBrain({ db: fx.db }, fx.owner.id, fx.org.id, fx.agent.id, { brain: "claude_code", account: ONE_AGENT });
  expect(await sharePlanWithOwnAgents(deps, fx.owner.id, fx.org.id, fx.agent.id)).toEqual([]);

  await setAgentBrain({ db: fx.db }, fx.owner.id, fx.org.id, fx.agent.id, { brain: "claude_code", account: PLAN });
  // Only its owner spreads it.
  expect(await sharePlanWithOwnAgents(deps, bianca.id, fx.org.id, fx.agent.id)).toEqual([]);
  expect(await sharePlanWithOwnAgents(deps, fx.owner.id, fx.org.id, fx.agent.id)).toEqual([none.id]);
  expect(await brainOf(none.id)).toBe(PLAN);
  expect([await brainOf(keyed.id), await brainOf(elsewhere.id), await brainOf(theirs.id)]).toEqual([null, null, null]);
  const [audit] = (await fx.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "agent.brain"))).filter(
    (a) => a.targetId === none.id,
  );
  expect(audit?.details).toMatchObject({ via: "plan_shared", from: fx.agent.id, to: { account: PLAN } });
  // Once it thinks, nothing changes on a second save.
  expect(await sharePlanWithOwnAgents(deps, fx.owner.id, fx.org.id, fx.agent.id)).toEqual([]);
});
