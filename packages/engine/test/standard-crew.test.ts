import { afterEach, expect, test } from "bun:test";
import { and, eq, isNull, schema, sql } from "@cyryx-orbit/db";
import {
  addStandardCrew,
  CREW_PLAYBOOKS,
  createAgent,
  crewInstructions,
  drainOutbox,
  HELLO_GAP_MS,
  isPlaybookId,
  listTeamTemplates,
  PLAYBOOK_IDS,
  STANDARD_CREW,
  STANDARD_CREW_JOB,
  saveOnboarding,
  sayTeamHello,
  updateOrgSettings,
  useTeamTemplate,
} from "../src";
import { type Fixture, setup } from "./fixtures";

/*
 * The standard team (ADR 0314): six Orbis beside Kepler, one expert per area, made once a workspace's onboarding ends
 * and offered to any other workspace as the first template.
 */

let f: Fixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const MODEL = { model: "claude-sonnet-5-5" };

async function liveAgents(fx: Fixture) {
  return fx.db
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, fx.org.id), isNull(schema.agents.archivedAt), isNull(schema.agents.builtin)));
}

async function playbooksOf(fx: Fixture, agentId: string) {
  return (
    await fx.db
      .select({ playbook: sql<string>`${schema.skills.metadata}->>'playbook'` })
      .from(schema.agentSkills)
      .innerJoin(schema.skills, eq(schema.skills.id, schema.agentSkills.skillId))
      .where(eq(schema.agentSkills.agentId, agentId))
  )
    .map((r) => r.playbook)
    .filter(Boolean)
    .sort();
}

test("each member is a whole expert: its playbooks exist, and its instructions say when it asks first", () => {
  expect(STANDARD_CREW.map((m) => m.name)).toEqual(["Argo", "Vega", "Lyra", "Orion", "Nova", "Cosmo"]);
  expect(PLAYBOOK_IDS).toContain("research-analyst");
  for (const m of STANDARD_CREW) {
    const ids = CREW_PLAYBOOKS[m.key];
    expect(ids.length).toBeGreaterThanOrEqual(2);
    expect(ids.length).toBeLessThanOrEqual(3);
    for (const id of ids) expect(isPlaybookId(id)).toBe(true);
    const text = crewInstructions(m.key);
    expect(text).toStartWith(`You are ${m.name}`);
    // Asks before what leaves the workspace or can't be undone, with the tools it has.
    expect(text).toContain("## Ask first, act after");
    expect(text).toContain("ask_user");
    expect(text).toContain("request_approval");
    // Never a guessed button.
    expect(text).toContain("Name a button only when the app gave you its label");
    // Every member knows the rest of the team by name.
    for (const other of STANDARD_CREW) expect(text).toContain(other.name);
    // Its own painted Orbi.
    expect(m.look.orbi).toBe(m.key);
  }
});

test("finishing the onboarding makes the standard team once: six experts with their playbooks, then nothing more", async () => {
  f = await setup({ rightHand: true });
  const fx = f;
  await fx.db
    .update(schema.organizations)
    .set({ onboardedAt: null, onboardingStep: "context" })
    .where(eq(schema.organizations.id, fx.org.id));
  const before = (await liveAgents(fx)).length;
  await saveOnboarding(fx.db, fx.owner.id, fx.org.id, { finished: true });
  // Finished again (a second tab): no second job.
  await saveOnboarding(fx.db, fx.owner.id, fx.org.id, { finished: true });
  const jobs = await fx.db.select().from(schema.outbox).where(eq(schema.outbox.kind, STANDARD_CREW_JOB));
  expect(jobs).toHaveLength(1);
  await drainOutbox(fx.db, fx.handlers, { now: new Date(Date.now() + 60_000) });
  const agents = await liveAgents(fx);
  expect(agents.length - before).toBe(6);
  for (const m of STANDARD_CREW) {
    const a = agents.find((x) => x.name === m.name);
    expect(a?.handle).toBe(m.key);
    expect(a?.instructions).toBe(crewInstructions(m.key));
    expect(a?.appearance?.orbi).toBe(m.key);
    expect(await playbooksOf(fx, a?.id ?? "")).toEqual([...CREW_PLAYBOOKS[m.key]].sort());
  }
  // The whole team is here: nothing left to make, and the gallery no longer offers it.
  expect(await addStandardCrew({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id)).toBeNull();
  const list = await listTeamTemplates({ db: fx.db }, fx.owner.id, fx.org.id, "en");
  expect(list.map((t) => t.id)).not.toContain("crew");
  await expect(useTeamTemplate({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, "crew", "en")).rejects.toThrow(
    "The whole standard team is already here",
  );
});

test("an agent already named like a member stands in for it, and a taken handle gets the next free one", async () => {
  f = await setup({ rightHand: true });
  const fx = f;
  // The onboarding's support agent is Cosmo already; someone else's agent holds @argo.
  await createAgent(fx.db, fx.owner.id, fx.org.id, { name: "Cosmo", handle: "cosmo", role: "Support" }, MODEL);
  await createAgent(fx.db, fx.owner.id, fx.org.id, { name: "Atlas", handle: "argo", role: "Ops" }, MODEL);
  const made = await addStandardCrew({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, "pt-BR");
  expect(made?.state).toBe("created");
  const agents = await liveAgents(fx);
  expect(agents.filter((a) => a.name === "Cosmo")).toHaveLength(1);
  expect(agents.find((a) => a.name === "Argo")?.handle).toBe("argo-2");
  // Its words in the person's language: the role under its name.
  expect(agents.find((a) => a.name === "Vega")?.role).toBe("Finanças");
});

test("a member of the standard team says its own hello, not a template agent's that shares its handle", async () => {
  f = await setup({ rightHand: true });
  const fx = f;
  await addStandardCrew({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, "en");
  const lyra = (await liveAgents(fx)).find((a) => a.name === "Lyra");
  await sayTeamHello({ db: fx.db }, fx.org.id, { agentId: lyra?.id, userId: fx.owner.id, how: "created" });
  const [line] = await fx.db
    .select({ body: schema.messages.body })
    .from(schema.messages)
    .where(and(eq(schema.messages.channelId, fx.general.id), eq(schema.messages.authorAgentId, lyra?.id ?? "")));
  // In the person's language (the fixture's is Portuguese): its own line, never the content template's.
  expect(line?.body).toBe("Oi, ana! Sou a Lyra. Me peça qualquer coisa que você precise descobrir.");
  expect(HELLO_GAP_MS).toBeGreaterThan(0);
});

test("a personal workspace gets the same six, each in its DM with the person", async () => {
  f = await setup({ rightHand: true });
  const fx = f;
  await updateOrgSettings(fx.db, fx.owner.id, fx.org.id, { mode: "personal" });
  const [crew] = await listTeamTemplates({ db: fx.db }, fx.owner.id, fx.org.id, "en");
  expect(crew?.id).toBe("crew");
  expect(crew?.team.agents.map((a) => [a.name, a.channel])).toEqual(STANDARD_CREW.map((m) => [m.name, ""]));
  expect(crew?.team.newChannels).toEqual([]);
});
