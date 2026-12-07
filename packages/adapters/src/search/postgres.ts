import { and, asc, type Database, desc, eq, gte, inArray, lt, rowsOf, type SQL, schema, sql } from "@cyryx-orbit/db";
import { contentWords } from "../stopwords";
import type { SearchDocument, SearchHit, SearchIndex, SearchIndexResolver, SearchQuery } from "./kinds";
import { messageFilterSql } from "./message-filter";
import { type DocumentRow, fuseRankings, hitOf } from "./ranking";
import { uuidArray } from "./sql-lists";

const docs = schema.searchDocuments;
const messages = schema.messages;
const pins = schema.messagePins;

const LIMIT_DEFAULT = 20;
const LIMIT_MOST = 100;
/** How many rows each ranking brings to the fusion (the nearest-vector query writes it as is). */
const RANKING_ROWS = 50;
const MAX_DISTANCE_DEFAULT = 0.75;

/**
 * One HNSW index holds every workspace's vectors, and by default pgvector takes the 40 nearest before any filter: a
 * small workspace could get almost none of its own. An iterative scan (pgvector 0.8) reads on until enough rows pass.
 */
const ITERATIVE_SCAN = sql`select set_config('hnsw.iterative_scan', 'relaxed_order', true),
  set_config('hnsw.ef_search', '100', true)`;

/** A vector as pgvector reads it; a value that isn't a finite number counts as 0. */
const vectorText = (values: number[]) => `[${values.map((x) => (Number.isFinite(x) ? x : 0)).join(",")}]`;

/** The row a document is stored as. Keywords ride on the title's second line: indexed and ranked as the title. */
function rowOf(orgId: string, doc: SearchDocument) {
  const keywords = doc.keywords?.trim();
  const title = doc.title ?? "";
  return {
    orgId,
    kind: doc.kind,
    sourceId: doc.sourceId,
    channelIds: doc.channelIds,
    title: keywords ? `${title.replace(/\n/g, " ")}\n${keywords}` : title,
    body: doc.body,
    embedding: doc.embedding ?? null,
    embeddingModel: doc.embedding ? (doc.embeddingModel ?? null) : null,
    sourceCreatedAt: doc.createdAt,
    updatedAt: new Date(),
  };
}

/** What the reader may see: the channels they see, and tasks and files by their own scopes. */
function visibleTo(q: SearchQuery): SQL {
  const ways = [sql`${docs.channelIds} <@ ${uuidArray(q.visibleChannelIds)}`];
  if (q.visibleIssueScopes?.length) {
    ways.push(sql`(${docs.kind} = 'issue' and ${docs.channelIds} <@ ${uuidArray(q.visibleIssueScopes)})`);
  }
  if (q.visibleFileScopes?.length) {
    ways.push(sql`(${docs.kind} = 'file' and ${docs.sourceId} = any(${uuidArray(q.visibleFileScopes)}))`);
  }
  return sql`(${sql.join(ways, sql` or `)})`;
}

/** Every condition but the text's: the workspace, what the reader sees, kinds, dates and message filters. */
function scopeOf(orgId: string, q: SearchQuery) {
  const onlyKinds = q.messages
    ? eq(docs.kind, "message")
    : q.kinds && q.kinds.length > 0
      ? inArray(docs.kind, q.kinds)
      : undefined;
  const onMessage = q.messages ? messageFilterSql(q.messages) : null;
  return and(
    eq(docs.orgId, orgId),
    visibleTo(q),
    onlyKinds,
    q.after ? gte(docs.sourceCreatedAt, q.after) : undefined,
    q.before ? lt(docs.sourceCreatedAt, q.before) : undefined,
    // `messages` is partitioned on `created_at` (ADR 0009): bounding it prunes the probe to one partition.
    // The document's copy went through a JS Date, so it is the message's time cut to the millisecond.
    onMessage
      ? sql`exists (select 1 from ${messages} where ${messages.orgId} = ${docs.orgId} and ${messages.id} = ${docs.sourceId}
          and ${messages.createdAt} >= ${docs.sourceCreatedAt}
          and ${messages.createdAt} < ${docs.sourceCreatedAt} + interval '1 millisecond' and ${onMessage})`
      : undefined,
    // Pins are few: the search starts from them instead of walking every message document.
    q.messages?.pinned
      ? sql`${docs.sourceId} in (select ${pins.messageId} from ${pins}
          where ${pins.channelId} = any(${uuidArray(q.visibleChannelIds)}) and ${pins.orgId} = ${orgId})`
      : undefined,
  );
}

/**
 * Hybrid search on Postgres (`search_documents`): full-text with
 * `websearch_to_tsquery('simple', …)` and, when vectors exist, cosine
 * distance with pgvector; the two rankings are fused with reciprocal-rank
 * fusion, plus a small recency bonus. Every query is scoped to the org and
 * filtered by visibility in SQL (`channel_ids <@ visible`).
 */
export function createPostgresSearchResolver(db: Database): SearchIndexResolver {
  // Older pgvector (0.7 and before) has no iterative scans: its vector queries run without them.
  let iterativeKnown: Promise<boolean> | undefined;
  function hasIterativeScans(): Promise<boolean> {
    iterativeKnown ??= db
      .execute(sql`select string_to_array(extversion, '.')::int[] >= array[0, 8] as iterative
        from pg_extension where extname = 'vector'`)
      .then(
        (result) => rowsOf<{ iterative: boolean }>(result)[0]?.iterative === true,
        () => {
          // Asked again next time: a failed look says nothing about the version.
          iterativeKnown = undefined;
          return false;
        },
      );
    return iterativeKnown;
  }

  /** The documents nearest to the query's vector within its distance, nearest first. */
  async function nearestRows(q: SearchQuery, scope: SQL | undefined): Promise<DocumentRow[]> {
    const vector = sql`${vectorText(q.embedding ?? [])}::vector`;
    const sameModel = q.embeddingModel ? sql`and ${docs.embeddingModel} = ${q.embeddingModel}` : sql``;
    // pgvector's shape for a filtered search with a distance cut: the filters inside, the cut outside.
    // `+ 0`: Postgres 17+ would trust the relaxed scan's order and skip the sort.
    const nearest = sql`with nearest as materialized (
        select ${docs.id} as id, ${docs.embedding} <=> ${vector} as distance from ${docs}
        where ${scope} and ${docs.embedding} is not null
          ${sameModel}
        order by distance limit 50
      ) select id from nearest where distance < ${q.maxDistance ?? MAX_DISTANCE_DEFAULT} order by distance + 0`;
    const result = (await hasIterativeScans())
      ? await db.transaction(async (tx) => {
          await tx.execute(ITERATIVE_SCAN);
          return tx.execute(nearest);
        })
      : await db.execute(nearest);
    const ids = rowsOf<{ id: string }>(result).map((row) => row.id);
    if (ids.length === 0) return [];
    const rows = await db.select().from(docs).where(inArray(docs.id, ids));
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }

  function indexFor(orgId: string): SearchIndex {
    return {
      backend: "postgres",
      async upsert(documents) {
        for (const doc of documents) {
          if (doc.orgId !== orgId) throw new Error("document belongs to another organization");
          const row = rowOf(orgId, doc);
          await db
            .insert(docs)
            .values(row)
            .onConflictDoUpdate({ target: [docs.kind, docs.sourceId], set: row });
        }
      },
      async delete(refs) {
        for (const ref of refs) {
          await db
            .delete(docs)
            .where(and(eq(docs.orgId, orgId), eq(docs.kind, ref.kind), eq(docs.sourceId, ref.sourceId)));
        }
      },
      async query(q): Promise<SearchHit[]> {
        const limit = Math.min(q.limit ?? LIMIT_DEFAULT, LIMIT_MOST);
        const text = q.text.trim();
        const filtered = Boolean(q.messages || q.after || q.before);
        if (!text && !q.embedding && !filtered) return [];
        const scope = scopeOf(orgId, q);
        const words = contentWords(text);
        const anyWord = q.match === "any" && words.length > 0;
        const tsQuery = anyWord
          ? sql`to_tsquery('simple', ${words.join(" | ")})`
          : sql`websearch_to_tsquery('simple', ${text})`;

        // By date: the full-text matches (or everything the filters let through), no vectors.
        const byDate = (!text && !q.embedding) || (q.sort && q.sort !== "relevance");
        if (byDate) {
          // Only words that say nothing, asked for any of them: nothing can match.
          if (text && q.match === "any" && !anyWord) return [];
          const rows = await db
            .select()
            .from(docs)
            .where(and(scope, text ? sql`${docs.tsv} @@ ${tsQuery}` : undefined))
            .orderBy(q.sort === "oldest" ? asc(docs.sourceCreatedAt) : desc(docs.sourceCreatedAt))
            .limit(limit);
          return rows.map((row) => hitOf(row, 0));
        }

        // Retrieval: matches per word of the document (a long one mentioning a word in passing doesn't outrank a
        // short one about it), doubled when the title has one. The title only multiplies: a common word in many
        // titles ("empresa") doesn't lift a page that barely mentions it.
        const density = sql`ts_rank_cd(${docs.tsv}, ${tsQuery}, 2|32)`;
        // "Pasta/Título" would parse as one path token: the slash goes, so the title's first word counts.
        const inTitle = sql`(to_tsvector('simple', replace(${docs.title}, '/', ' ')) @@ ${tsQuery})`;
        const rank = anyWord ? sql`(${density} * (1 + ${inTitle}::int))` : sql`ts_rank_cd(${docs.tsv}, ${tsQuery})`;
        const wordsMatched = sql.join(
          words.map((word) => sql`(${docs.tsv} @@ to_tsquery('simple', ${word}))::int`),
          sql` + `,
        );
        const relevant =
          anyWord && q.minTextRank
            ? sql`(${density} >= ${q.minTextRank} and (${inTitle} or (${wordsMatched}) >= 2))`
            : undefined;

        // Full-text and vector rankings run in parallel (one round trip each, not in sequence).
        const textRanking: Promise<DocumentRow[]> =
          text && (q.match !== "any" || anyWord)
            ? db
                .select()
                .from(docs)
                .where(and(scope, sql`${docs.tsv} @@ ${tsQuery}`, relevant))
                .orderBy(desc(rank), desc(docs.sourceCreatedAt))
                .limit(RANKING_ROWS)
            : Promise.resolve([]);
        const vectorRanking: Promise<DocumentRow[]> = q.embedding ? nearestRows(q, scope) : Promise.resolve([]);
        const [byText, byVector] = await Promise.all([textRanking, vectorRanking]);
        let vectorKept = byVector;
        if (q.minTextRank) {
          // Vector hits only reorder what the text let through.
          const passed = new Set(byText.map((row) => row.id));
          vectorKept = byVector.filter((row) => passed.has(row.id));
        }
        return fuseRankings([byText, vectorKept], limit, Date.now());
      },
    };
  }

  return {
    async forOrg(orgId) {
      return indexFor(orgId);
    },
  };
}
