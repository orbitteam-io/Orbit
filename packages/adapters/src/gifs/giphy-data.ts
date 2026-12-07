import { GIF_ID_PATTERN, type Gif, type GifSize } from "./kinds";

/** One rendition in GIPHY's answer: its address and size, sizes often written as strings. */
export interface GiphyRendition {
  url?: unknown;
  width?: unknown;
  height?: unknown;
}

export interface GiphyGif {
  id?: unknown;
  title?: unknown;
  rating?: unknown;
  images?: Record<string, GiphyRendition | undefined> | null;
}

/** GIPHY's API v1 answer for a page (a list) or a lookup (one GIF). */
export interface GiphyAnswer {
  data?: GiphyGif | GiphyGif[] | null;
  pagination?: { total_count?: unknown; count?: unknown; offset?: unknown };
  meta?: { status?: unknown; msg?: unknown };
}

/** One GIF as the server keeps it: what the app sees, its rating and the address of each of its files. */
export interface KnownGif {
  gif: Gif;
  rating: string;
  urls: Partial<Record<GifSize, string>>;
}

/**
 * Which of GIPHY's renditions serves each size, in order of preference (all GIF files). `preview` is about 200 px
 * wide for the picker's grid, `full` stays under 2 MB for about 300 px in a message, `still` is one frame for
 * people who turned motion off.
 */
const PREFERRED: ReadonlyArray<readonly [GifSize, readonly string[]]> = [
  ["preview", ["fixed_width", "fixed_width_downsampled", "fixed_height_small", "preview_gif"]],
  ["full", ["downsized", "fixed_height", "fixed_width", "downsized_medium"]],
  ["still", ["downsized_still", "fixed_width_still", "fixed_height_still", "original_still"]],
];

const TITLE_MAX = 140;

/**
 * Where the server may fetch a file: https on a host under giphy.com, its default port, no credentials. Anything
 * else (another host, a relative address that leaves, a malformed one) is null.
 */
export function giphyFileUrl(raw: string, base?: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".giphy.com")) return null;
  if (url.port !== "" && url.port !== "443") return null;
  if (url.username || url.password) return null;
  return url;
}

/** A width or height in whole pixels; 0 when it isn't a positive number. */
function pixels(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

/** The title on one line, cut to 140 characters with an ellipsis. */
function oneLineTitle(value: unknown): string {
  if (typeof value !== "string") return "";
  const line = value.replace(/\s+/g, " ").trim();
  if (line.length <= TITLE_MAX) return line;
  return `${line.slice(0, TITLE_MAX - 1).trimEnd()}…`;
}

/** The first rendition of `names` whose address is on GIPHY's hosts. */
function firstServed(images: Record<string, GiphyRendition | undefined>, names: readonly string[]) {
  for (const name of names) {
    const rendition = images[name];
    const address = rendition?.url;
    if (typeof address !== "string") continue;
    const url = giphyFileUrl(address);
    if (url) return { rendition, href: url.href };
  }
  return null;
}

/** A GIF of GIPHY's answer as the server keeps it; null without an id we accept or a file to show in a message. */
export function knownGifOf(raw: GiphyGif | null | undefined): KnownGif | null {
  if (!raw || typeof raw.id !== "string" || !GIF_ID_PATTERN.test(raw.id)) return null;
  const images: Record<string, GiphyRendition | undefined> =
    raw.images && typeof raw.images === "object" ? raw.images : {};
  const urls: Partial<Record<GifSize, string>> = {};
  let shown: GiphyRendition | undefined;
  for (const [size, names] of PREFERRED) {
    const found = firstServed(images, names);
    if (!found) continue;
    urls[size] = found.href;
    if (size === "full") shown = found.rendition;
  }
  if (!urls.full) return null;
  const gif: Gif = {
    id: raw.id,
    title: oneLineTitle(raw.title),
    width: pixels(shown?.width) || 1,
    height: pixels(shown?.height) || 1,
  };
  return { gif, rating: typeof raw.rating === "string" ? raw.rating : "", urls };
}
