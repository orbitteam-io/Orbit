import { readCapped } from "../read-capped";
import { type GiphyAnswer, giphyFileUrl, type KnownGif, knownGifOf } from "./giphy-data";
import {
  GIF_FILE_MAX_BYTES,
  GIF_ID_PATTERN,
  GIF_PAGE_MAX,
  type GifMediaFile,
  type GifPage,
  type GifProvider,
  GifProviderError,
  type GifRating,
  gifRatingAllowed,
} from "./kinds";
import { RecentMap } from "./recent-map";

/** How the server reaches GIPHY (tests pass a fake `fetch`). */
export interface GiphyOptions {
  fetch?: typeof fetch;
  /** GIPHY's API, `https://api.giphy.com` by default. */
  baseURL?: string;
  timeoutMs?: number;
  now?: () => number;
}

/** Limits GIPHY sets: the longest query it takes and the last offset of a search and of trending. */
const LONGEST_QUERY = 50;
const LAST_SEARCH_OFFSET = 4999;
const LAST_TRENDING_OFFSET = 499;

/** Kinds of file served on our origin: images only, never a page or a script. */
const SERVED_TYPES: ReadonlySet<string> = new Set(["image/gif", "image/webp", "image/png", "image/jpeg"]);
const DEFAULT_TIMEOUT_MS = 8_000;
const REDIRECTS_FOLLOWED = 3;

/** GIFs whose files the server knows, so most images are served without asking the API again. */
const KNOWN_GIFS = { capacity: 2_000, ttlMs: 12 * 3600_000 };
/** Result pages: trending and the picker's categories are the same for everyone. */
const KNOWN_PAGES = { capacity: 300, ttlMs: 10 * 60_000 };

type Params = Record<string, string | number | undefined>;
type Paging = { rating: GifRating; limit: number; offset: number };
type CachedPage = { entries: KnownGif[]; next: number | null };

/** GIPHY's own status for an answer: the one its `meta` states, else the HTTP status. */
function statusOf(res: Response, answer: GiphyAnswer | null): number {
  const stated = answer?.meta?.status;
  return typeof stated === "number" ? stated : res.status;
}

/** Whether a page of `count` GIFs at `offset` leaves more to ask for. */
function hasMore(count: number, offset: number, lastOffset: number, limit: number, totalCount: unknown): boolean {
  if (count === 0) return false;
  const after = offset + count;
  if (after > lastOffset) return false;
  const total = Number(totalCount);
  // Trending states no total: then only a full page says more may follow.
  return Number.isFinite(total) && total > 0 ? after < total : count >= limit;
}

/** The media type a response names, without its parameters, in lower case. */
function mediaType(res: Response): string {
  const header = res.headers.get("content-type") ?? "";
  return header.split(";")[0]?.trim().toLowerCase() ?? "";
}

/** Lets go of a response not used, so its connection is freed. */
async function discard(res: Response): Promise<void> {
  await res.body?.cancel().catch(() => undefined);
}

/**
 * GIPHY's API v1 (`/v1/gifs/search`, `/trending`, `/{id}`), our own calls with a fake `fetch` in tests. Every
 * answer is filtered by rating again here, so a GIF above the workspace's rating never reaches it whatever GIPHY
 * returns. Files come only from GIPHY's hosts over https, at most `GIF_FILE_MAX_BYTES`, and only as images.
 */
export function createGiphyGifs(options: GiphyOptions & { apiKey: string }): GifProvider {
  const send = options.fetch ?? fetch;
  const apiRoot = (options.baseURL ?? "https://api.giphy.com").replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const clock = options.now ?? Date.now;
  const gifsSeen = new RecentMap<KnownGif>(KNOWN_GIFS.capacity, KNOWN_GIFS.ttlMs, clock);
  const pagesSeen = new RecentMap<CachedPage>(KNOWN_PAGES.capacity, KNOWN_PAGES.ttlMs, clock);

  /**
   * One call to the API. GIPHY saying the GIF isn't there (400 or 404, in the status or in its `meta`) is null;
   * any other failure throws, a refusal stated only in `meta` (a 200 that says 403) included (`checkGiphyKey`).
   */
  async function callApi(path: string, params: Params): Promise<GiphyAnswer | null> {
    const url = new URL(`${apiRoot}/v1/gifs${path}`);
    url.searchParams.set("api_key", options.apiKey);
    for (const [name, value] of Object.entries(params)) {
      if (value === undefined || value === "") continue;
      url.searchParams.set(name, String(value));
    }
    let res: Response;
    try {
      res = await send(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      const why = error instanceof Error ? error.name : String(error);
      throw new GifProviderError(`GIPHY didn't answer: ${why}`);
    }
    const answer = ((await res.json().catch(() => null)) ?? null) as GiphyAnswer | null;
    const status = statusOf(res, answer);
    const missing = [res.status, status].some((s) => s === 400 || s === 404);
    if (missing) return null;
    if (res.ok && status < 300 && answer) return answer;
    const code = res.ok ? status : res.status;
    throw new GifProviderError(`GIPHY answered ${code}`, code);
  }

  /** A result page at the caller's rating; every GIF on it remembered for the media route. */
  async function resultPage(
    cacheName: string,
    path: string,
    params: Params,
    paging: Paging,
    lastOffset: number,
  ): Promise<GifPage> {
    const limit = Math.min(Math.max(1, Math.floor(paging.limit)), GIF_PAGE_MAX);
    const offset = Math.max(0, Math.floor(paging.offset));
    if (offset > lastOffset) return { gifs: [], next: null };
    const cacheKey = [cacheName, paging.rating, limit, offset].join("|");
    let cached = pagesSeen.get(cacheKey);
    if (cached === undefined) {
      const answer = await callApi(path, { ...params, rating: paging.rating, limit, offset });
      const list = Array.isArray(answer?.data) ? answer.data : [];
      const entries: KnownGif[] = [];
      for (const raw of list) {
        const known = knownGifOf(raw);
        if (known) entries.push(known);
      }
      const more = hasMore(list.length, offset, lastOffset, limit, answer?.pagination?.total_count);
      cached = { entries, next: more ? offset + list.length : null };
      pagesSeen.set(cacheKey, cached);
    }
    const gifs = [];
    for (const entry of cached.entries) {
      gifsSeen.set(entry.gif.id, entry);
      if (gifRatingAllowed(entry.rating, paging.rating)) gifs.push(entry.gif);
    }
    return { gifs, next: cached.next };
  }

  /** A GIF by id: from a page or lookup made lately, else asked of GIPHY; null when there is none. */
  async function findGif(id: string): Promise<KnownGif | null> {
    if (!GIF_ID_PATTERN.test(id)) return null;
    const remembered = gifsSeen.get(id);
    if (remembered) return remembered;
    const answer = await callApi(`/${encodeURIComponent(id)}`, {});
    const data = answer?.data;
    if (Array.isArray(data)) return null;
    const known = knownGifOf(data);
    if (known === null || known.gif.id !== id) return null;
    gifsSeen.set(id, known);
    return known;
  }

  /** A file at `address` on GIPHY's hosts, redirects within them followed: an image of at most the cap, else null. */
  async function fetchFile(address: string): Promise<GifMediaFile | null> {
    const signal = AbortSignal.timeout(timeoutMs);
    let target = giphyFileUrl(address);
    try {
      for (let hops = 0; target !== null && hops <= REDIRECTS_FOLLOWED; hops++) {
        const res = await send(target, { redirect: "manual", signal });
        if (res.status >= 300 && res.status < 400) {
          const next = res.headers.get("location");
          await discard(res);
          target = next ? giphyFileUrl(next, target.href) : null;
          continue;
        }
        const type = mediaType(res);
        const declared = Number(res.headers.get("content-length") ?? "0");
        if (!res.ok || !SERVED_TYPES.has(type) || declared > GIF_FILE_MAX_BYTES) {
          await discard(res);
          return null;
        }
        const bytes = await readCapped(res, GIF_FILE_MAX_BYTES);
        if (bytes === null || bytes.byteLength === 0) return null;
        return { body: bytes.buffer as ArrayBuffer, contentType: type };
      }
      return null;
    } catch {
      return null;
    }
  }

  const trending = (paging: Paging) => resultPage("trending", "/trending", {}, paging, LAST_TRENDING_OFFSET);

  return {
    name: "giphy",
    available: () => true,
    async search(input) {
      const query = input.query.replace(/\s+/g, " ").trim().slice(0, LONGEST_QUERY);
      if (query === "") return trending(input);
      const lang = input.lang && /^[a-z]{2}$/i.test(input.lang) ? input.lang.toLowerCase() : undefined;
      const cacheName = `search|${query.toLowerCase()}|${lang ?? ""}`;
      return resultPage(cacheName, "/search", { q: query, lang }, input, LAST_SEARCH_OFFSET);
    },
    trending,
    async get(id, rating) {
      const known = await findGif(id);
      if (known === null || !gifRatingAllowed(known.rating, rating)) return null;
      return known.gif;
    },
    async media(id, size, rating) {
      const known = await findGif(id).catch(() => null);
      const address = known?.urls[size];
      // A GIF above the workspace's rating isn't there, as in a search.
      if (!known || !address || !gifRatingAllowed(known.rating, rating)) return null;
      const file = await fetchFile(address);
      // GIPHY no longer has the file: the id is looked up afresh next time.
      if (file === null) gifsSeen.delete(id);
      return file;
    },
  };
}
