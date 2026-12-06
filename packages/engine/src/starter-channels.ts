import { type Executor, schema, sql } from "@cyryx-orbit/db";

const { channelMembers, channels, organizationMembers } = schema;

/**
 * The channels a team's workspace starts with besides #general, so every new workspace opens with the same sidebar:
 * Favorites, a few channels and the direct messages. A person renames, archives or leaves them as any other; the
 * onboarding's first agent adds its own (`first-agents.ts`). A personal workspace (ADR 0159) starts with none: its
 * list has no channel sections.
 */
export const STARTER_CHANNELS = [
  { name: "updates", topic: "News from the team and what the routines report" },
  { name: "ideas", topic: "Anything worth trying, for people and agents" },
] as const;

/**
 * Makes `STARTER_CHANNELS` in `orgId`, made by `makerId`, with every member of the workspace in them, in the caller's
 * transaction. One already there by its name is left as it is.
 */
export async function addStarterChannels(tx: Executor, orgId: string, makerId: string) {
  const made = await tx
    .insert(channels)
    .values(STARTER_CHANNELS.map((c) => ({ orgId, name: c.name, topic: c.topic, createdByUserId: makerId })))
    .onConflictDoNothing()
    .returning({ id: channels.id });
  for (const { id } of made)
    await tx.execute(sql`insert into ${channelMembers} (org_id, channel_id, user_id)
      select org_id, ${id}::uuid, user_id from ${organizationMembers} where org_id = ${orgId}::uuid
      on conflict do nothing`);
  return made;
}
