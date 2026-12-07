import { createGiphyGifs, type GiphyOptions } from "./giphy";
import { type GifProvider, GifProviderError } from "./kinds";

/** How long checking a key waits for GIPHY before the key is kept unchecked. */
const KEY_CHECK_TIMEOUT_MS = 5_000;

/**
 * GIPHY with the installation's key as it is now (ADR 0091, amended 2026-10-31): `key` is read on every call, so a
 * key the owner saves or removes in Settings works without a restart. One client for the current key, made on first
 * use and dropped, with its pages and lookups, when the key changes. Without a key it isn't `available`: a search
 * throws and a file is missing, as when GIPHY doesn't answer.
 */
export function createKeyedGifs(options: GiphyOptions & { key: () => string | null }): GifProvider {
  const { key, ...reach } = options;
  let made: { forKey: string; gifs: GifProvider } | null = null;

  /** The client for the key saved now, made again when the key changed; null while there is none. */
  function clientNow(): GifProvider | null {
    const apiKey = key();
    if (!apiKey) {
      made = null;
      return null;
    }
    if (made === null || made.forKey !== apiKey) made = { forKey: apiKey, gifs: createGiphyGifs({ ...reach, apiKey }) };
    return made.gifs;
  }

  function required(): GifProvider {
    const gifs = clientNow();
    if (gifs === null) throw new GifProviderError("This server has no GIPHY key");
    return gifs;
  }

  return {
    name: "giphy",
    available: () => key() !== null,
    search: async (input) => required().search(input),
    trending: async (input) => required().trending(input),
    get: async (id, rating) => required().get(id, rating),
    async media(id, size, rating) {
      const gifs = clientNow();
      if (gifs === null) return null;
      return (await gifs.media(id, size, rating)) ?? null;
    },
  };
}

/** What GIPHY says of a key: it answers, it refuses the key (401, 403), or nothing either way (no answer, a limit). */
export type GiphyKeyCheck = "ok" | "invalid" | "unknown";

/**
 * One cheap call with `apiKey` (one trending GIF, 5 s at most) before a key is kept (ADR 0091, amended 2026-10-31).
 * Only a refusal says the key is wrong.
 */
export async function checkGiphyKey(apiKey: string, options: GiphyOptions = {}): Promise<GiphyKeyCheck> {
  const probe = createGiphyGifs({ timeoutMs: KEY_CHECK_TIMEOUT_MS, ...options, apiKey });
  try {
    await probe.trending({ rating: "g", limit: 1, offset: 0 });
  } catch (error) {
    if (error instanceof GifProviderError && [401, 403].includes(error.status)) return "invalid";
    return "unknown";
  }
  return "ok";
}
