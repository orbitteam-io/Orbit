import { afterEach, expect, test } from "bun:test";
import { and, eq, schema, sql } from "@cyryx-orbit/db";
import {
  DECISION_RULES_SKILL,
  enabledSkills,
  ensureRightHandsSkills,
  RIGHT_HAND,
  RIGHT_HAND_SKILLS,
  SKILL_NAME,
} from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const keplerOf = async (fx: Fixture) => {
  const [kepler] = await fx.db
    .select()
    .from(schema.agents)
    .where(and(eq(schema.agents.orgId, fx.org.id), eq(schema.agents.builtin, RIGHT_HAND)));
  if (!kepler) throw new Error("no right hand");
  return kepler;
};

const extractorRows = (fx: Fixture) =>
  fx.db
    .select()
    .from(schema.skills)
    .where(
      and(
        eq(schema.skills.orgId, fx.org.id),
        sql`${schema.skills.metadata}->>'rightHand' = ${DECISION_RULES_SKILL.id}`,
      ),
    );

test("each skill of the right hand is whole: a valid name, a line that says when, and the method's steps", () => {
  for (const s of RIGHT_HAND_SKILLS) {
    expect(SKILL_NAME.test(s.id)).toBe(true);
    expect(s.line.length).toBeGreaterThan(40);
    expect(s.line.length).toBeLessThanOrEqual(1024);
  }
  const body = DECISION_RULES_SKILL.body;
  // The script's parts, in order: open, ask for material, check it, six lenses, filter, weigh, cross-check, deliver.
  const parts = [
    "## 1. Open with this",
    "## 2. Ask for the material",
    "## 3. Check the material",
    "## 4. Sweep with six lenses",
    "## 5. Questions that open the material",
    "## 6. Filter out common sense",
    "## 7. Weigh each one",
    "## 8. Cross-check",
    "## 9. Deliver it like this",
    "## Four things you never do",
    "## Keeping the thread",
  ];
  let at = -1;
  for (const part of parts) {
    const i = body.indexOf(part);
    expect(i).toBeGreaterThan(at);
    at = i;
  }
  for (const word of ["Decision", "Veto", "Priority", "Diagnosis", "Timing", "Risk"])
    expect(body).toContain(`**${word}**`);
  for (const word of ["[INFERRED]", "Where it appeared", "back to the rules", "had enough"])
    expect(body).toContain(word);
  // It speaks the person's language without exposing another locale in an English workspace.
  expect(body).toContain("Speak the language the person is talking to you in");
  expect(`${DECISION_RULES_SKILL.line}\n${body}`).not.toMatch(
    /\b(?:você|não|modo de pensar|heurísticas|regras de decisão|português)\b/i,
  );
});

test("a new workspace's right hand is born with the extractor on, as a team skill people see", async () => {
  f = await setup({ rightHand: true });
  const kepler = await keplerOf(f);
  const [row] = await extractorRows(f);
  expect(row).toMatchObject({ name: DECISION_RULES_SKILL.id, ownerUserId: null, deletedAt: null });
  expect(row).toMatchObject({ version: 1 });
  expect(row?.metadata).toMatchObject({ title: "Decision rules extractor" });
  const on = await enabledSkills(f.db, f.org.id, kepler.id);
  expect(on.map((s) => s.name)).toContain(DECISION_RULES_SKILL.id);
  // Other agents don't get it by themselves: people give it in Skills.
  expect((await enabledSkills(f.db, f.org.id, f.agent.id)).map((s) => s.name)).not.toContain(DECISION_RULES_SKILL.id);
});

test("the boot backfill gives it to a right hand made before it, once; a copy people deleted stays deleted", async () => {
  f = await setup({ rightHand: true });
  const kepler = await keplerOf(f);
  // As a workspace made before the skill existed.
  await f.db.delete(schema.skills).where(sql`${schema.skills.metadata}->>'rightHand' is not null`);
  expect(await extractorRows(f)).toHaveLength(0);
  expect(await ensureRightHandsSkills(f.db)).toBe(1);
  expect(await ensureRightHandsSkills(f.db)).toBe(0);
  expect((await enabledSkills(f.db, f.org.id, kepler.id)).map((s) => s.name)).toContain(DECISION_RULES_SKILL.id);
  // Someone removes it: their choice stands.
  await f.db
    .update(schema.skills)
    .set({ deletedAt: new Date() })
    .where(sql`${schema.skills.metadata}->>'rightHand' = ${DECISION_RULES_SKILL.id}`);
  expect(await ensureRightHandsSkills(f.db)).toBe(0);
  expect((await enabledSkills(f.db, f.org.id, kepler.id)).map((s) => s.name)).not.toContain(DECISION_RULES_SKILL.id);
});

test("the boot never replaces a person's version-1 lookalike or later edit", async () => {
  f = await setup({ rightHand: true });
  const [current] = await extractorRows(f);
  if (!current) throw new Error("no extractor");
  await f.db
    .update(schema.skills)
    .set({ body: "English.\n\nPortuguês: conteúdo antigo.", description: "modo de pensar", version: 1 })
    .where(eq(schema.skills.id, current.id));
  expect(await ensureRightHandsSkills(f.db)).toBe(0);
  expect((await extractorRows(f))[0]).toMatchObject({
    body: "English.\n\nPortuguês: conteúdo antigo.",
    description: "modo de pensar",
    version: 1,
  });

  await f.db
    .update(schema.skills)
    .set({ body: "My edited method", description: "My edited trigger", version: 3 })
    .where(eq(schema.skills.id, current.id));
  expect(await ensureRightHandsSkills(f.db)).toBe(0);
  expect((await extractorRows(f))[0]).toMatchObject({
    body: "My edited method",
    description: "My edited trigger",
    version: 3,
  });
});
