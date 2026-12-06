import { and, type Database, eq, isNull, schema, sql } from "@cyryx-orbit/db";
import { getAgent } from "../agents";
import { editsAgent } from "../audience";
import { recordAudit } from "../audit";
import { ForbiddenError, NotFoundError, ValidationError } from "../errors";
import { requirePermission } from "../organizations";
import { agentSkillList } from "../skills";
import { isPlaybookId, PLAYBOOKS, playbooksFor } from "./index";
import { ensurePlaybookSkills } from "./install";

const { agentSkills, skills } = schema;

/** Playbooks given to an agent in one go: a whole field's, at most (ADR 0275 addendum of 2026-12-04). */
export const MAX_PLAYBOOKS_AT_ONCE = 10;

/** One playbook as the apps list it to choose from: never its body. */
export interface PlaybookChoice {
  id: string;
  field: string;
  title: string;
  line: string;
}

/**
 * An agent's expert playbooks (ADR 0275 addendum of 2026-12-04), for an agent made before the library or without
 * them: the ones its role calls for (`suggested`, what "Make expert" gives), the ones it has on (`has`), and the
 * library to pick from. Whoever sees the agent reads it.
 */
export async function agentPlaybooks(db: Database, actorId: string, orgId: string, agentId: string) {
  await requirePermission(db, actorId, orgId, "read");
  const agent = await getAgent(db, orgId, agentId);
  if (!agent) throw new NotFoundError("Agent not found");
  const on = await db
    .select({ playbook: sql<string>`${skills.metadata}->>'playbook'` })
    .from(agentSkills)
    .innerJoin(skills, eq(skills.id, agentSkills.skillId))
    .where(
      and(
        eq(agentSkills.orgId, orgId),
        eq(agentSkills.agentId, agentId),
        eq(agentSkills.enabled, true),
        isNull(skills.deletedAt),
        isNull(skills.ownerUserId),
        sql`${skills.metadata}->>'playbook' is not null`,
      ),
    );
  const library: PlaybookChoice[] = PLAYBOOKS.map(({ id, field, title, line }) => ({ id, field, title, line }));
  return {
    suggested: playbooksFor(agent),
    has: [...new Set(on.map((r) => r.playbook).filter(isPlaybookId))],
    library,
  };
}

/**
 * Gives an agent playbooks of the library: each written once as the workspace's team skill (`ensurePlaybookSkills`)
 * and turned on for it, a copy taken away before turned on again. It only adds: the agent's other skills, what it
 * learned and "Learns on its own" stay as they are. Who edits the agent (`editsAgent`), as for its skills.
 */
export async function giveAgentPlaybooks(
  db: Database,
  actorId: string,
  orgId: string,
  agentId: string,
  ids: readonly string[],
) {
  const membership = await requirePermission(db, actorId, orgId, "read");
  const agent = await getAgent(db, orgId, agentId);
  if (!agent) throw new NotFoundError("Agent not found");
  if (!editsAgent(agent, actorId, membership)) {
    throw new ForbiddenError("Only who can edit the agent changes its skills");
  }
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) throw new ValidationError("Pick at least one playbook");
  if (wanted.length > MAX_PLAYBOOKS_AT_ONCE) throw new ValidationError(`At most ${MAX_PLAYBOOKS_AT_ONCE} at once`);
  if (!wanted.every(isPlaybookId)) throw new ValidationError("Unknown playbook");
  const installed = await ensurePlaybookSkills(db, actorId, orgId, wanted);
  for (const p of installed) {
    await db
      .insert(agentSkills)
      .values({ orgId, agentId, skillId: p.skillId, enabled: true })
      .onConflictDoUpdate({ target: [agentSkills.agentId, agentSkills.skillId], set: { enabled: true } });
  }
  await recordAudit(db, {
    orgId,
    actor: { type: "person", id: actorId },
    action: "agent.skills_changed",
    target: { type: "agent", id: agentId },
    details: { skills: installed.map((p) => ({ skillId: p.skillId, enabled: true })), via: "playbook" },
  });
  return agentSkillList(db, actorId, orgId, agentId);
}
