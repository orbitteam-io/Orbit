import { afterEach, expect, test } from "bun:test";
import { and, eq, schema, sql } from "@cyryx-orbit/db";
import {
  agentPlaybooks,
  createAgent,
  enabledSkills,
  FALLBACK_PLAYBOOK,
  giveAgentPlaybooks,
  isPlaybookId,
  MAX_AGENT_PLAYBOOKS,
  matchPlaybook,
  PLAYBOOK_FIELDS,
  PLAYBOOK_IDS,
  PLAYBOOK_MARK,
  PLAYBOOKS,
  playbooksFor,
  SKILL_NAME,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const MODEL = { model: "claude-sonnet-5-5" };

test("every playbook is a whole skill: a valid name, a line, the method's sections and pairs that exist", () => {
  expect(new Set(PLAYBOOK_IDS).size).toBe(PLAYBOOKS.length);
  for (const p of PLAYBOOKS) {
    expect(SKILL_NAME.test(p.id)).toBe(true);
    expect(PLAYBOOK_FIELDS).toContain(p.field);
    expect(p.line.length).toBeGreaterThan(20);
    expect(p.line.length).toBeLessThanOrEqual(200);
    // Deep but loadable in one read: a playbook loads whole into the run when used.
    expect(p.body.length).toBeLessThanOrEqual(40_000);
    for (const section of [
      "## How this expert thinks",
      "## When to use",
      "## Diagnostic questions",
      "## Principles",
      "## Heuristics",
      "## Frameworks",
      "## Templates",
      "## Worked example",
      "## Hard cases",
      "## Decision rules",
      "## Self-review",
      "## Quality checklist",
      "## What to deliver",
    ]) {
      expect(p.body).toContain(section);
    }
    expect(p.body).toMatch(/## (Method|\w+ method)/);
    for (const pair of p.pairs) expect(isPlaybookId(pair)).toBe(true);
    expect(p.pairs).not.toContain(p.id);
  }
  // The generalist's is only the fallback: no role picks it.
  expect(PLAYBOOKS.at(-1)?.id).toBe(FALLBACK_PLAYBOOK);
});

test("a role picks its field's playbook, in English or Portuguese, accents and case aside", () => {
  expect(matchPlaybook({ role: "Atendimento" })).toBe("support-desk");
  expect(matchPlaybook({ role: "Cobrança" })).toBe("collections-specialist");
  expect(matchPlaybook({ role: "Dev" })).toBe("senior-engineer");
  expect(matchPlaybook({ role: "Engineering" })).toBe("senior-engineer");
  expect(matchPlaybook({ role: "Vendas" })).toBe("consultative-selling");
  expect(matchPlaybook({ role: "Tráfego pago" })).toBe("launch-and-paid-traffic");
  expect(matchPlaybook({ role: "Funil de vendas" })).toBe("funnel-builder");
  expect(matchPlaybook({ role: "Ofertas" })).toBe("offer-architect");
  expect(matchPlaybook({ role: "Financeiro" })).toBe("small-business-cfo");
  expect(matchPlaybook({ role: "Recrutamento" })).toBe("recruiting");
  expect(matchPlaybook({ role: "Trips" })).toBe("travel-planner");
  // The role weighs more than the instructions.
  expect(matchPlaybook({ role: "Suporte", instructions: "Also helps with sales and proposals." })).toBe("support-desk");
  // Whole words only: "devops" is not "dev".
  expect(matchPlaybook({ role: "DevOps" })).toBe("devops-reliability");
  expect(matchPlaybook({ role: "Astronomy club" })).toBeNull();
});

test("every agent is born with its main playbook and what it pairs with, the generalist's when no field fits", () => {
  expect(playbooksFor({ role: "Atendimento" })).toEqual(["support-desk", "knowledge-base-curator", "customer-success"]);
  expect(playbooksFor({ role: "Astronomy club" })).toEqual([FALLBACK_PLAYBOOK]);
  // Named ones come first, unknown ids are dropped, and the main one's pairs fill up to the cap.
  expect(playbooksFor({ role: "Atendimento" }, ["funnel-builder", "nope"])).toEqual([
    "funnel-builder",
    "offer-architect",
    "direct-response-copywriter",
  ]);
  expect(playbooksFor({}, ["negotiation", "offer-architect", "senior-engineer", "recruiting"])).toHaveLength(
    MAX_AGENT_PLAYBOOKS,
  );
});

test("a new agent gets its playbooks as the workspace's skills, marked as its craft, shared by the next one", async () => {
  f = await setup();
  const db = f.db;
  const ida = await createAgent(
    db,
    f.owner.id,
    f.org.id,
    { name: "Ida", handle: "ida", role: "Atendimento", instructions: "Answers on WhatsApp.", playbooks: "auto" },
    MODEL,
  );
  // Its instructions stay as written; its list of skills says which are its craft.
  expect(ida.instructions).toBe("Answers on WhatsApp.");
  const listed = await enabledSkills(db, f.org.id, ida.id);
  expect(listed.find((s) => s.name === "support-desk")?.description).toStartWith(PLAYBOOK_MARK);
  const given = async (agentId: string) =>
    (
      await db
        .select({ slug: schema.skills.slug, playbook: sql<string>`${schema.skills.metadata}->>'playbook'` })
        .from(schema.agentSkills)
        .innerJoin(schema.skills, eq(schema.skills.id, schema.agentSkills.skillId))
        .where(eq(schema.agentSkills.agentId, agentId))
    )
      .map((r) => r.playbook)
      .sort();
  expect(await given(ida.id)).toEqual(["customer-success", "knowledge-base-curator", "support-desk"]);
  // A second agent of the same field shares the skills: one per playbook in the workspace.
  const talia = await createAgent(
    db,
    f.owner.id,
    f.org.id,
    { name: "Talia", handle: "talia", role: "Suporte", playbooks: "auto" },
    MODEL,
  );
  expect(await given(talia.id)).toEqual(["customer-success", "knowledge-base-curator", "support-desk"]);
  const rows = await db
    .select({ id: schema.skills.id })
    .from(schema.skills)
    .where(and(eq(schema.skills.orgId, f.org.id), sql`${schema.skills.metadata}->>'playbook' = 'support-desk'`));
  expect(rows).toHaveLength(1);
  // A team skill that already had the name keeps it: the playbook's copy takes the next one.
  await db.insert(schema.skills).values({
    orgId: f.org.id,
    slug: "recruiting",
    name: "recruiting",
    description: "Ours",
    body: "Ours",
    source: "manual",
  });
  const rh = await createAgent(
    db,
    f.owner.id,
    f.org.id,
    { name: "Rh", handle: "rh", role: "Recrutamento", playbooks: "auto" },
    MODEL,
  );
  expect((await enabledSkills(db, f.org.id, rh.id)).map((s) => s.name)).toContain("recruiting-2");
  // None asked for (an agent brought from another app): no playbook, instructions as given.
  const kept = await createAgent(
    db,
    f.owner.id,
    f.org.id,
    { name: "Kept", handle: "kept", role: "Dev", instructions: "Mine." },
    MODEL,
  );
  expect(kept.instructions).toBe("Mine.");
  expect(await given(kept.id)).toEqual([]);
});

test('an agent made without playbooks gets its role\'s on "Make expert", keeps its skills, and anyone else is refused', async () => {
  f = await setup();
  const db = f.db;
  const gaia = await createAgent(
    db,
    f.owner.id,
    f.org.id,
    { name: "Gaia", handle: "gaia", role: "Marketing", instructions: "Runs the studio's Instagram." },
    MODEL,
  );
  const before = await agentPlaybooks(db, f.owner.id, f.org.id, gaia.id);
  expect(before.has).toEqual([]);
  expect(before.suggested).toEqual(playbooksFor({ role: "Marketing" }));
  expect(before.library.length).toBe(PLAYBOOKS.length);
  expect(JSON.stringify(before.library)).not.toContain("## How this expert thinks");

  const list = await giveAgentPlaybooks(db, f.owner.id, f.org.id, gaia.id, before.suggested);
  const on = list.filter((s) => s.enabled).map((s) => (s.metadata as { playbook?: string }).playbook);
  expect(on.sort()).toEqual([...before.suggested].sort());
  expect((await agentPlaybooks(db, f.owner.id, f.org.id, gaia.id)).has.sort()).toEqual([...before.suggested].sort());
  const [named] = await db
    .select({ title: schema.skills.title })
    .from(schema.skills)
    .where(
      and(eq(schema.skills.orgId, f.org.id), sql`${schema.skills.metadata}->>'playbook' = ${before.suggested[0]}`),
    );
  expect(named?.title).toBe(PLAYBOOKS.find((p) => p.id === before.suggested[0])?.title ?? "");
  expect((await enabledSkills(db, f.org.id, gaia.id)).every((s) => s.description.startsWith(PLAYBOOK_MARK))).toBe(true);

  // A whole field at once: the rest of Marketing joins, nothing written twice.
  const marketing = PLAYBOOKS.filter((p) => p.field === "marketing").map((p) => p.id);
  await giveAgentPlaybooks(db, f.owner.id, f.org.id, gaia.id, marketing);
  expect((await agentPlaybooks(db, f.owner.id, f.org.id, gaia.id)).has.sort()).toEqual([...marketing].sort());
  const rows = await db
    .select({ id: schema.skills.id })
    .from(schema.skills)
    .where(and(eq(schema.skills.orgId, f.org.id), sql`${schema.skills.metadata}->>'playbook' is not null`));
  expect(rows.length).toBe(marketing.length);

  const member = await addMember(db, f.org.id, "member", "Rui");
  await expect(giveAgentPlaybooks(db, member.id, f.org.id, gaia.id, ["sales-closer"])).rejects.toThrow();
  await expect(giveAgentPlaybooks(db, f.owner.id, f.org.id, gaia.id, ["not-a-playbook"])).rejects.toThrow(
    "Unknown playbook",
  );
});
