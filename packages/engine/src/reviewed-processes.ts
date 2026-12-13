import { and, type Executor, eq, inArray, schema } from "@cyryx-orbit/db";

/** Retiring a reviewed catalogue revision blocks both installation and subsequent runs.
 * Independent, previously installed user copies are deliberately separate from catalogue releases. */
export const RETIRED_PROCESSES: readonly string[] = [];
export const processSource = "orbit.reviewed";
export async function retiredProcess(
  db: Executor,
  orgId: string,
  agentId: string,
  retired: readonly string[] = RETIRED_PROCESSES,
) {
  if (!retired.length) return false;
  const { importItems } = schema;
  const [found] = await db
    .select({ id: importItems.id })
    .from(importItems)
    .where(
      and(
        eq(importItems.orgId, orgId),
        eq(importItems.kind, "agent"),
        eq(importItems.targetId, agentId),
        eq(importItems.sourceApp, processSource),
        inArray(importItems.sourceRef, [...retired]),
      ),
    )
    .limit(1);
  if (found) return true;
  // An admin may have assigned the same skill to another Orbi before it was retired.
  const { agentSkills } = schema;
  const [linked] = await db
    .select({ id: importItems.id })
    .from(importItems)
    .innerJoin(
      agentSkills,
      and(eq(agentSkills.orgId, importItems.orgId), eq(agentSkills.skillId, importItems.targetId)),
    )
    .where(
      and(
        eq(importItems.orgId, orgId),
        eq(importItems.kind, "skill"),
        eq(importItems.sourceApp, processSource),
        inArray(importItems.sourceRef, [...retired]),
        eq(agentSkills.agentId, agentId),
        eq(agentSkills.enabled, true),
      ),
    )
    .limit(1);
  return !!linked;
}
