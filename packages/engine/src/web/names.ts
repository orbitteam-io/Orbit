import type { ArtifactDeps } from "../artifacts";
import type { ResolveHost } from "../net-guard";
import type { ToolContext } from "../tools/types";

/** Web calls' usage rows have no tokens and no model, and whatever reads model calls skips them. */
export const WEB_USAGE_PROVIDER = "web";

/**
 * The public web, read by every agent in every run (ADR 0109). No scope, like `ask_user`: API brains have them as
 * tools and computer brains through the engine's MCP bridge, and a person can still take one from an agent
 * (`deny:web_fetch`). Neither writes anything: a search asks a provider, a fetch is one GET past the public-address
 * guard. Each call is a step of the run (the Tool Gateway's) and a usage row.
 *
 * A search asks, until one answers: Brave (`BRAVE_SEARCH_API_KEY`), SearXNG (`SEARXNG_URL`), the agent's own browser
 * where it may use one (Google, then Bing or DuckDuckGo when one shows a captcha or a block), then DuckDuckGo's HTML
 * page.
 */
export const WEB_SEARCH_TOOL = "web_search";
export const WEB_FETCH_TOOL = "web_fetch";

/**
 * Pictures on the public web (ADR 0196 §8), placed in a live file by their address. It asks Brave's image search
 * (`BRAVE_SEARCH_API_KEY`), SearXNG's images (`SEARXNG_URL`), or else Wikimedia Commons, which needs no key and names
 * each picture's author and license. A result has the picture's own address, its size, its page and a credit, and
 * `look` lets the model see the first thumbnails, brought past the same guard as any picture.
 */
export const IMAGE_SEARCH_TOOL = "image_search";

/**
 * Pictures from the public web shown in the conversation (ADR 0217). The server brings each one past the guard a live
 * file's pictures use and saves it as a picture file where the run posts, so the reply carries it for people to see.
 * The apps never load an address an agent wrote: it would tell the site who reads, and the address could hold what
 * the run read. Offered only where files can be saved (`WebToolDeps.artifacts`).
 */
export const SHOW_IMAGE_TOOL = "show_image";
/** How many pictures one call and one run may show: about what a reply holds as cards. */
export const SHOW_IMAGE_LIMITS = { perCall: 6, perRun: 10 } as const;

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

/** A picture an image search found. */
export interface ImageSearchResult {
  title: string;
  /** The picture's own address, which an op that places a picture takes as its `url`. */
  url: string;
  /** A small copy, for looking. */
  thumbnail: string | null;
  width: number | null;
  height: number | null;
  /** The page it sits on. */
  page: string | null;
  /** Who made it and its license, when the source tells. */
  credit: string | null;
}

/**
 * Opens a page in the agent's own browser (`BrowserToolSource.readPage`). Null: the agent has no browser it may use;
 * an empty text: the page didn't open.
 */
export type BrowserPageReader = (ctx: ToolContext, url: string) => Promise<{ text: string; url: string | null } | null>;

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

export interface WebToolDeps {
  braveKey?: string | null;
  searxngUrl?: string | null;
  browser?: BrowserPageReader | null;
  fetch?: Fetch;
  resolveHost?: ResolveHost;
  /**
   * On a self-hosted server (ADR 0237), a `fetch` through the computer that lends the workspace its internet right
   * now, or null (`EgressFetch.lentFetch`). Pages and DuckDuckGo's page try it first and their usual way when it fails,
   * unless the workspace uses that computer's internet alone (`only`, on the Cloud too), where its failure is the
   * tool's. Search services (Brave, SearXNG) never go through it.
   */
  lent?: (orgId: string) => Promise<{ fetch: Fetch; only: boolean } | null>;
  /** Where `show_image` keeps its pictures; without it, that tool isn't offered. */
  artifacts?: ArtifactDeps | null;
  usage?: {
    recordExternalUsage(input: {
      orgId: string;
      agentId: string;
      runId?: string;
      kind: "agent";
      provider: string;
      model: string;
      inputTokens: number;
      outputTokens: number;
      costNanoUsd: number;
    }): Promise<unknown>;
  } | null;
}
