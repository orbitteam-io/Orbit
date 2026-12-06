import { and, type Database, eq, isNull, schema, sql } from "@cyryx-orbit/db";
import { recordAudit } from "../audit";
import { type Playbook, playbookOf } from "./index";

const { agentSkills, skills } = schema;

/** A playbook as one skill of a workspace. */
export interface InstalledPlaybook {
  playbook: Playbook;
  skillId: string;
  /** Its name in the workspace: the playbook's id, or `<id>-2` when a skill of the team already had that name. */
  slug: string;
}

/**
 * The workspace's skill for each playbook, written from the library the first time an agent there needs it (ADR 0275).
 * One skill per playbook in a workspace, shared by every agent born with it, so what agents learn on it (ADR 0120)
 * serves them all. A copy a person removed is written again; one they changed is kept as it is.
 */
export async function ensurePlaybookSkills(db: Database, actorId: string, orgId: string, ids: readonly string[]) {
  const out: InstalledPlaybook[] = [];
  for (const id of ids) {
    const playbook = playbookOf(id);
    if (!playbook) continue;
    const [kept] = await db
      .select({ id: skills.id, slug: skills.slug })
      .from(skills)
      .where(
        and(
          eq(skills.orgId, orgId),
          isNull(skills.ownerUserId),
          isNull(skills.deletedAt),
          sql`${skills.metadata}->>'playbook' = ${id}`,
        ),
      )
      .limit(1);
    if (kept) {
      out.push({ playbook, skillId: kept.id, slug: kept.slug });
      continue;
    }
    const taken = new Set(
      (
        await db
          .select({ slug: skills.slug })
          .from(skills)
          .where(and(eq(skills.orgId, orgId), isNull(skills.ownerUserId), sql`${skills.slug} like ${`${id}%`}`))
      ).map((r) => r.slug),
    );
    let slug = id;
    for (let n = 2; taken.has(slug); n++) slug = `${id}-${n}`;
    const [row] = await db
      .insert(skills)
      .values({
        orgId,
        slug,
        name: slug,
        // Its name and line for people from the library, so the apps show "Offer architect", not its slug.
        title: playbook.title,
        summary: playbook.line,
        description: playbook.line,
        body: playbook.body,
        source: "manual",
        createdByUserId: actorId,
        metadata: { title: playbook.title, playbook: id, field: playbook.field },
      })
      .returning({ id: skills.id });
    if (!row) throw new Error("playbook skill insert returned nothing");
    await recordAudit(db, {
      orgId,
      actor: { type: "person", id: actorId },
      action: "skill.created",
      target: { type: "skill", id: row.id },
      details: { name: slug, via: "playbook" },
    });
    out.push({ playbook, skillId: row.id, slug });
  }
  return out;
}

/** Turns the playbooks' skills on for one agent. */
export async function givePlaybooks(db: Database, orgId: string, agentId: string, installed: InstalledPlaybook[]) {
  if (installed.length === 0) return;
  await db
    .insert(agentSkills)
    .values(installed.map((p) => ({ orgId, agentId, skillId: p.skillId, enabled: true })))
    .onConflictDoNothing();
}
