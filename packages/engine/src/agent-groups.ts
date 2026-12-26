import type { PubSub } from "@cyryx-orbit/adapters";
import {
  and,
  asc,
  type Database,
  type Executor,
  eq,
  inArray,
  isNotNull,
  isNull,
  rowsOf,
  schema,
  sql,
} from "@cyryx-orbit/db";
import { listsAgentSql, listsAllAgents, managesAgent, REACH_COLUMNS } from "./audience";
import { channelsInSector, writeChannelOrder } from "./channel-sectors";
import { channelAudienceSql, managesChannel } from "./channels";
import { ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { publishOrgEvent } from "./events";
import { getMembership, type Membership, requirePermission } from "./organizations";
import { ROLE_COLORS, ROLE_ICONS } from "./permissions";
import { type ReportsToChange, setReportsTo } from "./reporting";
import { forgetTeam } from "./team";

const { agentGroups, agents, channelMembers, channels } = schema;

/**
 * A group of agents as every app reads it (ADR 0083): the groups in the workspace's order, each with its agents in
 * theirs. Shown as a setor (ADR 0148): its mark, who leads it and who covers for them.
 */
export interface AgentGroupView {
  id: string;
  name: string;
  agentIds: string[];
  color: string;
  icon: string;
  leadUserId: string | null;
  backupUserId: string | null;
  /** The supervisor a person picked for it (`setSectorSupervisor`); null: none picked, or it was archived. */
  supervisorAgentId: string | null;
}

/** What a group's look and people may change to; null clears a person. */
export interface AgentGroupPatch {
  name?: string;
  index?: number;
  color?: string;
  icon?: string;
  leadUserId?: string | null;
  backupUserId?: string | null;
}

export interface AgentGroupDeps {
  db: Database;
  pubsub?: PubSub;
}

const MAX_GROUPS = 50;

const groupNotFound = () => new NotFoundError("Group not found", "agent_group.not_found");

const cleanName = (name: string) => {
  const n = name.trim().slice(0, 80);
  if (!n) throw new ValidationError("name is required");
  return n;
};

/** `item` at `index` among `others` (clamped to the ends). */
const placeAt = <T>(others: T[], item: T, index: number) => {
  const at = Math.max(0, Math.min(others.length, Math.trunc(index)));
  return [...others.slice(0, at), item, ...others.slice(at)];
};

const groupRows = (db: Executor, orgId: string) =>
  db
    .select()
    .from(agentGroups)
    .where(eq(agentGroups.orgId, orgId))
    .orderBy(asc(agentGroups.position), asc(agentGroups.createdAt));

/** The workspace's groups with their agents (archived ones left out). No permission check. */
export async function agentGroupViews(db: Executor, orgId: string): Promise<AgentGroupView[]> {
  const groups = await groupRows(db, orgId);
  const members = await db
    .select({ id: agents.id, groupId: agents.groupId })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), isNotNull(agents.groupId), isNull(agents.archivedAt)))
    .orderBy(asc(agents.groupPosition), asc(agents.createdAt));
  const supervisorIds = groups.flatMap((g) => (g.supervisorAgentId ? [g.supervisorAgentId] : []));
  const live = new Set(
    supervisorIds.length === 0
      ? []
      : (
          await db
            .select({ id: agents.id })
            .from(agents)
            .where(and(eq(agents.orgId, orgId), inArray(agents.id, supervisorIds), isNull(agents.archivedAt)))
        ).map((a) => a.id),
  );
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    agentIds: members.filter((m) => m.groupId === g.id).map((m) => m.id),
    color: g.color,
    icon: g.icon,
    leadUserId: g.leadUserId,
    backupUserId: g.backupUserId,
    supervisorAgentId: g.supervisorAgentId && live.has(g.supervisorAgentId) ? g.supervisorAgentId : null,
  }));
}

/**
 * Tells every open app of the workspace to read the groups again (an org broadcast), and gives them as they are now to
 * `userId` (`listAgentGroups`). The event carries no list: it grows with the agents, and Postgres NOTIFY refuses
 * payloads near 8000 bytes.
 */
async function announce(deps: AgentGroupDeps, userId: string, orgId: string) {
  // Team rows carry their department's name (`loadTeam`): a move or a rename changes them too.
  forgetTeam(orgId);
  await publishOrgEvent(deps.pubsub, { type: "org.broadcast", orgId, event: { type: "agent.groups" } });
  return listAgentGroups(deps.db, userId, orgId);
}

/**
 * `ids`, each an agent here not archived and one `by` manages (`managesAgent`, ADR 0085 addendum of 2026-11-17): who
 * merely holds "Editar qualquer agente" doesn't arrange a private agent.
 */
async function requireAgents(
  db: Executor,
  orgId: string,
  ids: string[],
  by: { userId: string; membership: Membership },
) {
  const found = await db
    .select({ id: agents.id, ...REACH_COLUMNS })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), inArray(agents.id, ids), isNull(agents.archivedAt)));
  if (found.length !== ids.length) throw new NotFoundError("Agent not found");
  if (found.some((a) => !managesAgent(a, by.userId, by.membership))) throw new ForbiddenError();
}

const oneOf = (list: readonly string[], value: string, what: string) => {
  if (!list.includes(value)) throw new ValidationError(`Unknown ${what}`, `agent_group.bad_${what}`);
  return value;
};

/** The color, icon and people a patch sets, checked: a person must be in the workspace. */
async function lookOf(db: Executor, orgId: string, patch: AgentGroupPatch) {
  const set: Partial<typeof agentGroups.$inferInsert> = {};
  if (patch.color !== undefined) set.color = oneOf(ROLE_COLORS, patch.color, "color");
  if (patch.icon !== undefined) set.icon = oneOf(ROLE_ICONS, patch.icon, "icon");
  for (const key of ["leadUserId", "backupUserId"] as const) {
    const id = patch[key];
    if (id === undefined) continue;
    if (id !== null && !(await getMembership(db, id, orgId)))
      throw new ValidationError("That person isn't in the workspace", "agent_group.not_member");
    set[key] = id;
  }
  return set;
}

/** `ids` in this order inside `groupId` (null: in no group). */
async function placeAgents(tx: Executor, orgId: string, groupId: string | null, ids: string[]) {
  for (const [i, id] of ids.entries()) {
    await tx
      .update(agents)
      .set({ groupId, groupPosition: i })
      .where(and(eq(agents.id, id), eq(agents.orgId, orgId)));
  }
}

/**
 * `ids`, each a named channel here not archived that `by` may move (`managesChannel`: who manages channels, and its
 * creator), as for putting it in a sector one at a time.
 */
async function requireChannels(
  db: Database,
  orgId: string,
  ids: string[],
  by: { userId: string; membership: Membership },
) {
  const found = await db
    .select()
    .from(channels)
    .where(
      and(
        eq(channels.orgId, orgId),
        inArray(channels.id, ids),
        eq(channels.kind, "channel"),
        isNull(channels.archivedAt),
      ),
    );
  if (found.length !== ids.length) throw new NotFoundError("Channel not found");
  for (const channel of found) {
    if (!(await managesChannel(db, by.membership, by.userId, channel)))
      throw new ForbiddenError("Only the channel's creator or who manages channels can move it");
  }
}

/** The sectors holding a channel `userId` sees in the sidebar (ADR 0240): public ones, theirs, their roles'. */
async function sectorsWithChannels(db: Database, userId: string, orgId: string) {
  const rows = rowsOf<{ group_id: string }>(
    await db.execute(sql`select distinct c.group_id from ${channels} c
      left join ${channelMembers} cm on cm.org_id = c.org_id and cm.channel_id = c.id and cm.user_id = ${userId}
      where c.org_id = ${orgId}::uuid and c.kind = 'channel' and c.archived_at is null and c.group_id is not null
        and (c.visibility = 'public' or cm.id is not null or ${channelAudienceSql("c", sql`${userId}`)})`),
  );
  return new Set(rows.map((r) => r.group_id));
}

/**
 * Anyone in the workspace reads them, with only the agents their lists name (`listsAgentSql`). Who doesn't list every
 * agent (`listsAllAgents`) gets no group left without one of those or a channel they see (ADR 0240): they don't
 * arrange the groups. Who does keeps the empty ones, but not one that only private agents (`isPrivateAgent`) filled.
 */
export async function listAgentGroups(db: Database, userId: string, orgId: string): Promise<AgentGroupView[]> {
  const membership = await requirePermission(db, userId, orgId, "read");
  const [groups, rows, withChannels] = await Promise.all([
    agentGroupViews(db, orgId),
    db
      .select({ id: agents.id })
      .from(agents)
      .where(
        and(
          eq(agents.orgId, orgId),
          isNull(agents.archivedAt),
          listsAgentSql("agents", sql`${userId}::text`, membership),
        ),
      ),
    sectorsWithChannels(db, userId, orgId),
  ]);
  const listed = new Set(rows.map((r) => r.id));
  const all = listsAllAgents(membership);
  return groups
    .map((g) => ({ ...g, agentIds: g.agentIds.filter((id) => listed.has(id)) }))
    .filter((g, i) => g.agentIds.length > 0 || withChannels.has(g.id) || (all && groups[i]?.agentIds.length === 0));
}

/**
 * Adds a group after the others, with `agentIds` in it in that order (out of any group they were in), and `channelIds`
 * ("Novo setor com #canal", ADR 0240). Owners and admins, with agents they manage (`requireAgents`) and channels they
 * may move (`requireChannels`). An import brings its sections of agents in through this too, one call per section.
 */
export async function createAgentGroup(
  deps: AgentGroupDeps,
  userId: string,
  orgId: string,
  input: { name: string; agentIds?: string[]; channelIds?: string[]; color?: string; icon?: string },
): Promise<AgentGroupView[]> {
  const membership = await requirePermission(deps.db, userId, orgId, "manage_agents");
  const name = cleanName(input.name);
  const ids = [...new Set(input.agentIds ?? [])];
  const channelIds = [...new Set(input.channelIds ?? [])];
  if (channelIds.length) await requireChannels(deps.db, orgId, channelIds, { userId, membership });
  const look = await lookOf(deps.db, orgId, { color: input.color, icon: input.icon });
  await deps.db.transaction(async (tx) => {
    const groups = await groupRows(tx, orgId);
    if (groups.length >= MAX_GROUPS) {
      throw new ValidationError(`A workspace holds at most ${MAX_GROUPS} groups`, "agent_group.too_many", {
        max: MAX_GROUPS,
      });
    }
    if (ids.length) await requireAgents(tx, orgId, ids, { userId, membership });
    const [group] = await tx
      .insert(agentGroups)
      .values({ orgId, name, position: (groups.at(-1)?.position ?? -1) + 1, ...look })
      .returning({ id: agentGroups.id });
    if (group) await placeAgents(tx, orgId, group.id, ids);
    if (group && channelIds.length) await writeChannelOrder(tx, orgId, group.id, channelIds);
  });
  return announce(deps, userId, orgId);
}

/**
 * Renames a group, moves it among the groups (`index`: its place among the others), or changes its color, icon, lead
 * or substitute. Owners and admins.
 */
export async function updateAgentGroup(
  deps: AgentGroupDeps,
  userId: string,
  orgId: string,
  groupId: string,
  patch: AgentGroupPatch,
): Promise<AgentGroupView[]> {
  await requirePermission(deps.db, userId, orgId, "manage_agents");
  const groups = await groupRows(deps.db, orgId);
  const group = groups.find((g) => g.id === groupId);
  if (!group) throw groupNotFound();
  const name = patch.name === undefined ? undefined : cleanName(patch.name);
  const set = { ...(await lookOf(deps.db, orgId, patch)), ...(name === undefined ? {} : { name }) };
  const index = patch.index;
  await deps.db.transaction(async (tx) => {
    if (Object.keys(set).length > 0) await tx.update(agentGroups).set(set).where(eq(agentGroups.id, group.id));
    if (index === undefined) return;
    const order = placeAt(
      groups.filter((g) => g.id !== group.id),
      group,
      index,
    );
    for (const [i, g] of order.entries()) {
      if (g.position !== i) await tx.update(agentGroups).set({ position: i }).where(eq(agentGroups.id, g.id));
    }
  });
  return announce(deps, userId, orgId);
}

/**
 * Deletes a group; its agents go back to no group (the foreign key clears theirs, archived ones too). Owners and
 * admins who manage every agent in it (`managesAgent`, ADR 0085 addendum of 2026-11-17): deleting it takes each one out
 * of its department, which who merely holds `manage_agents` doesn't do to a private agent (`requireAgents`).
 */
export async function deleteAgentGroup(
  deps: AgentGroupDeps,
  userId: string,
  orgId: string,
  groupId: string,
  mergeInto?: string,
): Promise<AgentGroupView[]> {
  const membership = await requirePermission(deps.db, userId, orgId, "manage_agents");
  await deps.db.transaction(async (tx) => {
    if (mergeInto) {
      if (mergeInto === groupId) throw new ValidationError("Choose a different department");
      // Concurrent merges take both locks in one order. The FK keeps new members out during the move.
      const ids = [groupId, mergeInto];
      const pair = await tx
        .select({ id: agentGroups.id })
        .from(agentGroups)
        .where(and(eq(agentGroups.orgId, orgId), inArray(agentGroups.id, ids)))
        .orderBy(asc(agentGroups.id))
        .for("update");
      if (pair.length !== 2) throw groupNotFound();
      const members = await tx
        .select({ ...REACH_COLUMNS, id: agents.id, groupId: agents.groupId })
        .from(agents)
        .where(and(eq(agents.orgId, orgId), inArray(agents.groupId, ids)))
        .orderBy(asc(agents.groupPosition), asc(agents.id))
        .for("update");
      if (members.some((a) => !managesAgent(a, userId, membership)))
        throw new ForbiddenError("Cannot manage all agents");
      // Include archived channels so they retain their department if restored later.
      const affected = await tx
        .select()
        .from(channels)
        .where(and(eq(channels.orgId, orgId), inArray(channels.groupId, ids)))
        .orderBy(asc(channels.id))
        .for("update");
      for (const channel of affected) {
        if (
          channel.groupId === groupId &&
          !(await managesChannel(tx as unknown as Database, membership, userId, channel))
        )
          throw new ForbiddenError("Cannot move a channel in this department");
      }
      const ordered = [mergeInto, groupId].flatMap((id) => members.filter((a) => a.groupId === id).map((a) => a.id));
      await placeAgents(tx, orgId, mergeInto, [...new Set(ordered)]);
      const incoming = await channelsInSector(tx, orgId, groupId);
      if (incoming.length) {
        const current = await channelsInSector(tx, orgId, mergeInto);
        await writeChannelOrder(tx, orgId, mergeInto, [...new Set([...current, ...incoming])]);
      }
      await tx
        .update(channels)
        .set({ groupId: mergeInto })
        .where(and(eq(channels.orgId, orgId), eq(channels.groupId, groupId)));
      await tx.delete(agentGroups).where(eq(agentGroups.id, groupId));
      return;
    }
    // Locked, so no agent joins it between the check and the delete.
    const [group] = await tx
      .select({ id: agentGroups.id })
      .from(agentGroups)
      .where(and(eq(agentGroups.id, groupId), eq(agentGroups.orgId, orgId)))
      .for("update");
    if (!group) throw groupNotFound();
    const inIt = await tx
      .select(REACH_COLUMNS)
      .from(agents)
      .where(and(eq(agents.orgId, orgId), eq(agents.groupId, group.id)));
    if (inIt.some((a) => !managesAgent(a, userId, membership)))
      throw new ForbiddenError("Only who manages every agent in a group deletes it");
    // Its channels go to the end of the ones in no sector, in their order.
    const moving = await channelsInSector(tx, orgId, group.id);
    if (moving.length)
      await writeChannelOrder(tx, orgId, null, [...(await channelsInSector(tx, orgId, null)), ...moving]);
    await tx.delete(agentGroups).where(eq(agentGroups.id, group.id));
  });
  return announce(deps, userId, orgId);
}

/**
 * Moves an agent into a group, at `index` among its other agents (the end without one), or out of any group
 * (`groupId` null: back with the agents in none, in the workspace's order). Who manages the agent (`requireAgents`).
 */
export async function moveAgentToGroup(
  deps: AgentGroupDeps,
  userId: string,
  orgId: string,
  agentId: string,
  input: { groupId: string | null; index?: number },
): Promise<AgentGroupView[]> {
  const membership = await requirePermission(deps.db, userId, orgId, "manage_agents");
  await requireAgents(deps.db, orgId, [agentId], { userId, membership });
  const { groupId, index } = input;
  await deps.db.transaction(async (tx) => {
    if (groupId === null) return placeAgents(tx, orgId, null, [agentId]);
    const [group] = await tx
      .select({ id: agentGroups.id })
      .from(agentGroups)
      .where(and(eq(agentGroups.id, groupId), eq(agentGroups.orgId, orgId)));
    if (!group) throw groupNotFound();
    const others = await tx
      .select({ id: agents.id })
      .from(agents)
      .where(and(eq(agents.orgId, orgId), eq(agents.groupId, group.id), isNull(agents.archivedAt)))
      .orderBy(asc(agents.groupPosition), asc(agents.createdAt));
    const ids = others.map((a) => a.id).filter((id) => id !== agentId);
    await placeAgents(tx, orgId, group.id, placeAt(ids, agentId, index ?? ids.length));
  });
  return announce(deps, userId, orgId);
}

/**
 * A squad's "Supervisor" (ADR 0148 addendum of 2026-12-09): picks the agent its agents report to and keeps the pick on
 * the squad, so it holds as chosen. In one call every agent of the squad but the supervisor reports to it; a supervisor
 * inside the squad that reported to one of its own squad's agents (the one before it, say) reports to nobody first, so
 * the pick never makes a loop. Null clears it: the agents that reported to the one before report to nobody. All or
 * none (`setReportsTo`): a line too deep is refused with `agent.line_deep`, and the pick isn't kept. Returns the
 * groups and the lines as they were, for Undo.
 */
export async function setSectorSupervisor(
  deps: AgentGroupDeps,
  userId: string,
  orgId: string,
  groupId: string,
  supervisorId: string | null,
): Promise<{ groups: AgentGroupView[]; previous: ReportsToChange[]; previousSupervisorId: string | null }> {
  const membership = await requirePermission(deps.db, userId, orgId, "manage_agents");
  const [group] = (await agentGroupViews(deps.db, orgId)).filter((g) => g.id === groupId);
  if (!group) throw groupNotFound();
  if (supervisorId) await requireAgents(deps.db, orgId, [supervisorId], { userId, membership });
  const rows = await deps.db
    .select({ id: agents.id, reportsToAgentId: agents.reportsToAgentId, builtin: agents.builtin })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), isNull(agents.archivedAt)));
  const line = new Map(rows.map((r) => [r.id, r.reportsToAgentId]));
  const supervisor = supervisorId ? rows.find((r) => r.id === supervisorId) : undefined;
  if (supervisor?.builtin) throw new ValidationError("The navigator supervises no squad", "agent.reports_to");
  const inSquad = new Set(group.agentIds);
  const before = group.supervisorAgentId ?? sharedLine(group.agentIds, line);
  const changes: ReportsToChange[] = [];
  if (supervisorId) {
    // A supervisor that answers, up its line, to an agent of its own squad would close a loop: it reports to nobody.
    for (
      let at = line.get(supervisorId) ?? null, seen = 0;
      at && seen < rows.length;
      at = line.get(at) ?? null, seen++
    ) {
      if (inSquad.has(at)) {
        changes.push({ agentId: supervisorId, reportsToAgentId: null });
        break;
      }
    }
    for (const id of group.agentIds)
      if (id !== supervisorId && line.get(id) !== supervisorId)
        changes.push({ agentId: id, reportsToAgentId: supervisorId });
  } else if (before) {
    for (const id of group.agentIds) if (line.get(id) === before) changes.push({ agentId: id, reportsToAgentId: null });
  }
  const { previous } = await setReportsTo(deps, userId, orgId, changes);
  await deps.db
    .update(agentGroups)
    .set({ supervisorAgentId: supervisorId })
    .where(and(eq(agentGroups.orgId, orgId), eq(agentGroups.id, groupId)));
  return { groups: await announce(deps, userId, orgId), previous, previousSupervisorId: group.supervisorAgentId };
}

/** The agent most of `ids` report to (a squad picked before its supervisor was kept), else null. */
function sharedLine(ids: readonly string[], line: ReadonlyMap<string, string | null>) {
  const count = new Map<string, number>();
  for (const id of ids) {
    const to = line.get(id);
    if (to) count.set(to, (count.get(to) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}
