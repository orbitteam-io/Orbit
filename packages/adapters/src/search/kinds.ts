/** What every search backend shares (ADR 0017, 0123, 0167): the documents indexed, the questions asked, the hits. */

export type SearchKind = "message" | "context_item" | "issue" | "file" | "wiki" | "action";

export interface SearchDocument {
  orgId: string;
  kind: SearchKind;
  sourceId: string;
  /**
   * Visibility travels with the document (ADR 0017): a reader must see EVERY
   * channel listed (most restrictive of the sources). Empty = whole org.
   */
  channelIds: string[];
  title?: string;
  body: string;
  /** Words it is also found by, never shown (a memory's English key, ADR 0167): matched like its title. */
  keywords?: string;
  /** Optional vector (EMBEDDING_DIMENSIONS); without it the doc is full-text only. */
  embedding?: number[] | null;
  embeddingModel?: string | null;
  createdAt: Date;
}

export interface SearchQuery {
  text: string;
  /** Query vector, when an embedding provider is configured. */
  embedding?: number[] | null;
  /** The model that made `embedding`: only documents it embedded are compared, so a reindex half done never mixes two. */
  embeddingModel?: string;
  /** Channels the reader can see. Enforced by every implementation. */
  visibleChannelIds: string[];
  /** Scopes the reader sees on tasks' documents only: a DM's id here reaches its tasks, never its messages. */
  visibleIssueScopes?: string[];
  /** Files' documents the reader sees by their own id (`sourceId`), past their channels: shared with them (ADR 0157). */
  visibleFileScopes?: string[];
  kinds?: SearchKind[];
  limit?: number;
  /**
   * `all` (default): every word must match (websearch syntax). `any`: at least one word that says something (stopwords
   * left out), ranked by how dense the matches are in the document, with a match in its title first (retrieval).
   */
  match?: "all" | "any";
  /**
   * With `any`, for retrieval that must say nothing when nothing fits (a run's context): a full-text hit is kept only
   * when its matches' density (`ts_rank_cd` normalization 2|32) reaches this and it matches two of the words or one in
   * its title. Vector hits then only reorder those: alone they bring nothing.
   */
  minTextRank?: number;
  /** Vector hits farther than this cosine distance are dropped (default 0.75, i.e. similarity < 0.25). */
  maxDistance?: number;
  /** Only documents whose source was created at or after `after` and before `before` (ADR 0123). */
  after?: Date;
  before?: Date;
  /** Only message documents whose message passes every filter (ADR 0123). */
  messages?: MessageFilter;
  /**
   * `relevance` (default): text and vector ranks fused. `newest` / `oldest`: full-text matches by date, or every
   * document that passes the filters when there is no text (no text and `relevance` lists the newest).
   */
  sort?: "relevance" | "newest" | "oldest";
}

/** What a message has (ADR 0123): a link in its text, a file, an image (an image file, a GIF or a sticker), a card. */
export type MessageHas = "link" | "file" | "image" | "card";
export const MESSAGE_HAS: readonly MessageHas[] = ["link", "file", "image", "card"];

/** Message filters (ADR 0123). Within `from` and within `mentions` any one matches; everything else must match. */
export interface MessageFilter {
  fromUserIds?: string[];
  fromAgentIds?: string[];
  authorType?: "person" | "agent";
  mentionsUserIds?: string[];
  mentionsAgentIds?: string[];
  has?: MessageHas[];
  pinned?: boolean;
}

export interface SearchHit {
  kind: SearchKind;
  sourceId: string;
  channelIds: string[];
  title: string;
  snippet: string;
  /** Fused rank score (higher is better); comparable only within one query. */
  score: number;
  createdAt: Date;
}

/** A search backend for one organization: Postgres (core) or Turbopuffer (Cloud). */
export interface SearchIndex {
  readonly backend: string;
  upsert(docs: SearchDocument[]): Promise<void>;
  delete(refs: { kind: SearchKind; sourceId: string }[]): Promise<void>;
  query(q: SearchQuery): Promise<SearchHit[]>;
}

/**
 * Picks the search backend per organization (ADR 0002). The core always answers
 * Postgres and knows nothing about plans; the Cloud billing module replaces
 * this resolver.
 */
export interface SearchIndexResolver {
  forOrg(orgId: string): Promise<SearchIndex>;
}
