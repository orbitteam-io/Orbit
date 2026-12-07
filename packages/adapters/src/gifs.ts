/**
 * GIF search (ADR 0091). Optional: the server has it only with a GIPHY key, `GIPHY_API_KEY` or, on a server that
 * isn't Orbit's own, the one the installation's owner adds in Settings (`createKeyedGifs`); without one the
 * app shows no GIF tab and agents send only their own stickers. The key never leaves the server, and neither does
 * the provider's address: the app loads every GIF through the server (`media`), so a viewer's browser never talks
 * to it.
 *
 * The pieces live in `./gifs/*`: what every source shares, GIPHY's answers, GIPHY itself, the key read on every
 * call, and the fake for tests.
 */
export { createFakeGifs, FAKE_GIFS, type FakeGif, tinyGif } from "./gifs/fake";
export { createGiphyGifs, type GiphyOptions } from "./gifs/giphy";
export { checkGiphyKey, createKeyedGifs, type GiphyKeyCheck } from "./gifs/keyed";
export {
  GIF_FILE_MAX_BYTES,
  GIF_ID_PATTERN,
  GIF_PAGE_MAX,
  GIF_SIZES,
  type Gif,
  type GifMediaFile,
  type GifPage,
  type GifProvider,
  GifProviderError,
  type GifRating,
  type GifSize,
  gifRatingAllowed,
} from "./gifs/kinds";
