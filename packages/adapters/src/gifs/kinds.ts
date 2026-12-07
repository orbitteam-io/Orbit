/** What every GIF source shares: what a GIF is to the app, how pages come back, ratings and the errors. */

export type GifRating = "g" | "pg";

/** Which file of a GIF: a small one for the picker, the one shown in a message, or a still frame. */
export type GifSize = "preview" | "full" | "still";

export const GIF_SIZES = ["preview", "full", "still"] as const satisfies readonly GifSize[];

/** A GIF id as the server accepts it (GIPHY's are letters and digits): anything else is no GIF. */
export const GIF_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Most GIFs one page asks for (GIPHY's limit for a beta key). */
export const GIF_PAGE_MAX = 50;

/** Largest file the media route sends (GIPHY's `downsized` is under 2 MB). */
export const GIF_FILE_MAX_BYTES = 8 * 1024 * 1024;

export interface Gif {
  id: string;
  /** The provider's title (outside text). */
  title: string;
  /** Of the `full` file, in pixels. */
  width: number;
  height: number;
}

export interface GifPage {
  gifs: Gif[];
  /** The offset of the next page; null = no more. */
  next: number | null;
}

export interface GifMediaFile {
  body: ReadableStream<Uint8Array> | ArrayBuffer;
  contentType: string;
}

export interface GifProvider {
  readonly name: string;
  /**
   * Whether it can search now. Always for GIPHY with its key and the fake; the keyed provider only while the
   * installation has a key. Synchronous: the routes and the settings ask on every request.
   */
  available(): boolean;
  /** `lang`: the person's language (two letters), to match words in it. */
  search(input: { query: string; rating: GifRating; lang?: string; limit: number; offset: number }): Promise<GifPage>;
  trending(input: { rating: GifRating; limit: number; offset: number }): Promise<GifPage>;
  /** One GIF by id; null when it doesn't exist or is rated above `rating`. */
  get(id: string, rating: GifRating): Promise<Gif | null>;
  /** One file of a GIF, for the server's media route; null when it doesn't exist or is rated above `rating`. */
  media(id: string, size: GifSize, rating: GifRating): Promise<GifMediaFile | null>;
}

/** The provider didn't answer as it should (no answer in time, a refused key, a limit, an outage). */
export class GifProviderError extends Error {
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "GifProviderError";
    this.status = status;
  }
}

/**
 * How strong each rating is, mildest first (`y` is GIPHY's older word for the youngest). A rating missing here is
 * never shown, wherever the workspace sets its limit.
 */
const STRENGTH = new Map<string, number>([
  ["y", 0],
  ["g", 0],
  ["pg", 1],
  ["pg-13", 2],
  ["r", 3],
]);

/** Whether a GIF rated `rating` may be shown where `max` is the most allowed (g < pg < pg-13 < r). */
export function gifRatingAllowed(rating: string | null | undefined, max: GifRating): boolean {
  const strength = STRENGTH.get((rating ?? "").trim().toLowerCase());
  const ceiling = max === "g" || max === "pg" ? STRENGTH.get(max) : undefined;
  return strength !== undefined && ceiling !== undefined && strength <= ceiling;
}
