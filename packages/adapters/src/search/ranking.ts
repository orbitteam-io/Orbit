import type { schema } from "@cyryx-orbit/db";
import type { SearchHit, SearchKind } from "./kinds";

export type DocumentRow = typeof schema.searchDocuments.$inferSelect;

/** Reciprocal-rank fusion constant: dampens the weight of top ranks. */
const FUSION_K = 60;
/** A hit's recency bonus: up to 10% at once, halved every 30 days. */
const RECENT_BONUS = 0.1;
const HALF_LIFE_DAYS = 30;
const DAY_MS = 86_400_000;
const SNIPPET_CHARS = 300;

/** A row as the reader sees it: the title's first line (its keywords stay hidden), the body's start. */
export function hitOf(row: DocumentRow, score: number): SearchHit {
  return {
    kind: row.kind as SearchKind,
    sourceId: row.sourceId,
    channelIds: row.channelIds,
    title: row.title.split("\n")[0] ?? "",
    snippet: row.body.slice(0, SNIPPET_CHARS),
    score,
    createdAt: row.sourceCreatedAt,
  };
}

/**
 * The rankings fused, each row scoring `1 / (k + its place)` in every ranking it is in, then lifted a little when
 * recent; the best `limit` first.
 */
export function fuseRankings(rankings: DocumentRow[][], limit: number, now: number): SearchHit[] {
  const fused = new Map<string, { score: number; row: DocumentRow }>();
  for (const ranking of rankings) {
    for (const [place, row] of ranking.entries()) {
      const entry = fused.get(row.id) ?? { score: 0, row };
      entry.score += 1 / (FUSION_K + place + 1);
      fused.set(row.id, entry);
    }
  }
  const scored = [...fused.values()].map(({ score, row }) => {
    const ageDays = (now - row.sourceCreatedAt.getTime()) / DAY_MS;
    return { score: score * (1 + RECENT_BONUS * 0.5 ** (ageDays / HALF_LIFE_DAYS)), row };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ score, row }) => hitOf(row, score));
}
