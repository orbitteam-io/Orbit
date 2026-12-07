import { type SQL, schema, sql } from "@cyryx-orbit/db";
import type { MessageFilter, MessageHas } from "./kinds";
import { textArray, uuidArray } from "./sql-lists";

/** `meta` keys of the messages that carry a card (approvals, questions, proposals, mission and browser cards). */
const CARD_META_KEYS = [
  "approvalId",
  "questionId",
  "secretRequest",
  "actionCard",
  "browserHandoff",
  "missionPlan",
  "missionCommand",
  "missionDelivery",
  "missionReport",
  "longWork",
];

const m = schema.messages;
const files = schema.artifacts;
const versions = schema.artifactVersions;
const pins = schema.messagePins;

/** The ids of the files a message carries, as text: `meta.artifacts[*].id`. */
const carriedIds = sql`select jsonb_path_query(${m.meta}, '$.artifacts[*].id') #>> '{}'`;

/** At least one of `conditions`, or nothing to require when there are none. */
function anyOf(conditions: (SQL | null)[]): SQL | null {
  const given = conditions.filter((c): c is SQL => c !== null);
  return given.length > 0 ? sql`(${sql.join(given, sql` or `)})` : null;
}

/** The condition for one thing a message has. */
function hasCondition(has: MessageHas): SQL | null {
  switch (has) {
    case "link":
      return sql`${m.body} ~* 'https?://'`;
    case "file":
      // A deleted file stays in `meta.artifacts` (only `artifacts.deleted_at` says it is gone). Polls, choice cards
      // and blocks ride in `meta.artifacts` too, and they are not files.
      return sql`exists (select 1 from jsonb_path_query(${m.meta}, '$.artifacts[*].id') as f(id)
        where not exists (select 1 from ${files} where ${files.orgId} = ${m.orgId} and ${files.id}::text = f.id #>> '{}'
          and (${files.deletedAt} is not null or ${files.kind} in ('block', 'poll', 'choices'))))`;
    case "card":
      return sql`(jsonb_exists_any(${m.meta}, ${textArray(CARD_META_KEYS)}) or exists (
        select 1 from ${files} where ${files.orgId} = ${m.orgId} and ${files.deletedAt} is null and ${files.kind} in ('poll', 'choices')
          and ${files.id}::text in (${carriedIds})))`;
    case "image":
      return sql`(jsonb_path_exists(${m.meta}, '$.media.kind') or exists (
        select 1 from ${files} join ${versions} on ${versions.artifactId} = ${files.id} and ${versions.version} = ${files.currentVersion}
        where ${files.orgId} = ${m.orgId} and ${files.deletedAt} is null and ${versions.contentType} like 'image/%'
          and ${files.id}::text in (${carriedIds})))`;
    default:
      return null;
  }
}

/** The SQL condition on `messages` for a filter (ADR 0123), or null when it filters nothing. */
export function messageFilterSql(filter: MessageFilter): SQL | null {
  const required: SQL[] = [];
  const from = anyOf([
    filter.fromUserIds?.length ? sql`${m.authorUserId} = any(${textArray(filter.fromUserIds)})` : null,
    filter.fromAgentIds?.length ? sql`${m.authorAgentId} = any(${uuidArray(filter.fromAgentIds)})` : null,
  ]);
  if (from) required.push(from);
  if (filter.authorType) required.push(sql`${m.authorType} = ${filter.authorType}`);
  const mentions = anyOf([
    filter.mentionsUserIds?.length ? sql`${m.mentionedUserIds} && ${textArray(filter.mentionsUserIds)}` : null,
    filter.mentionsAgentIds?.length ? sql`${m.mentionedAgentIds} && ${uuidArray(filter.mentionsAgentIds)}` : null,
  ]);
  if (mentions) required.push(mentions);
  for (const has of new Set(filter.has ?? [])) {
    const condition = hasCondition(has);
    if (condition) required.push(condition);
  }
  if (filter.pinned) {
    required.push(
      sql`exists (select 1 from ${pins} where ${pins.channelId} = ${m.channelId} and ${pins.messageId} = ${m.id})`,
    );
  }
  return required.length > 0 ? sql.join(required, sql` and `) : null;
}
