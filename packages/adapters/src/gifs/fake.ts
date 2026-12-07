import { type Gif, type GifPage, type GifProvider, type GifRating, type GifSize, gifRatingAllowed } from "./kinds";

/** The smallest GIF there is (1×1, transparent), base64: what the fake serves for every file. */
const ONE_PIXEL_GIF = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

/** The one-pixel GIF's bytes. */
export function tinyGif(): ArrayBuffer {
  const bytes = Uint8Array.from(atob(ONE_PIXEL_GIF), (char) => char.charCodeAt(0));
  return bytes.buffer;
}

export interface FakeGif extends Gif {
  rating: string;
}

/** What the fake answers by default: a GIF per picker category, and three rated above `g` (`pg`, `pg-13`, `r`). */
export const FAKE_GIFS: FakeGif[] = [
  { id: "fakeCelebration1", title: "Celebration dance", width: 480, height: 270, rating: "g" },
  { id: "fakeCelebration2", title: "Office celebration", width: 400, height: 400, rating: "g" },
  { id: "fakeThanks1", title: "Thank you so much", width: 480, height: 360, rating: "g" },
  { id: "fakeOk1", title: "Ok deal handshake", width: 480, height: 270, rating: "g" },
  { id: "fakeApplause1", title: "Applause standing ovation", width: 480, height: 270, rating: "g" },
  { id: "fakeWow1", title: "Wow mind blown", width: 360, height: 360, rating: "g" },
  { id: "fakeCoffee1", title: "Coffee time", width: 480, height: 480, rating: "g" },
  { id: "fakeMorning1", title: "Good morning sunshine", width: 480, height: 270, rating: "g" },
  { id: "fakeBye1", title: "See you tomorrow wave", width: 480, height: 270, rating: "g" },
  { id: "fakeFriday1", title: "Friday dance party", width: 480, height: 270, rating: "g" },
  { id: "fakeOops1", title: "Oops spilled", width: 480, height: 270, rating: "g" },
  { id: "fakeThinking1", title: "Thinking hmm", width: 480, height: 270, rating: "g" },
  { id: "fakeParty1", title: "Wild celebration party", width: 480, height: 270, rating: "pg" },
  { id: "fakeParty2", title: "Party all night", width: 480, height: 270, rating: "pg-13" },
  { id: "fakeWild1", title: "Too wild", width: 480, height: 270, rating: "r" },
];

type Paging = { rating: GifRating; limit: number; offset: number };

/** What the app sees of a fake GIF: everything but its rating. */
function shown(fake: FakeGif): Gif {
  const { rating: _rating, ...gif } = fake;
  return gif;
}

/** The GIFs of `list` allowed at the rating, sliced at the page asked for. */
function pageOf(list: readonly FakeGif[], paging: Paging): GifPage {
  const allowed = list.filter((fake) => gifRatingAllowed(fake.rating, paging.rating));
  const slice = allowed.slice(paging.offset, paging.offset + paging.limit);
  const end = paging.offset + slice.length;
  const next = slice.length > 0 && end < allowed.length ? end : null;
  return { gifs: slice.map(shown), next };
}

/**
 * A GIF provider for tests: deterministic answers from `gifs` (a search matches any of its words in a title),
 * a tiny real GIF for every file, and every call recorded.
 */
export function createFakeGifs(options: { gifs?: FakeGif[] } = {}) {
  const catalog = options.gifs ?? FAKE_GIFS;
  const calls = {
    search: [] as { query: string; rating: GifRating; lang?: string; limit: number; offset: number }[],
    trending: [] as Paging[],
    get: [] as { id: string; rating: GifRating }[],
    media: [] as { id: string; size: GifSize; rating: GifRating }[],
  };
  /** The fake GIF `id`, when it exists and the rating allows it. */
  const visible = (id: string, rating: GifRating) => {
    const fake = catalog.find((g) => g.id === id);
    return fake && gifRatingAllowed(fake.rating, rating) ? fake : null;
  };
  const provider: GifProvider & { calls: typeof calls } = {
    name: "fake",
    calls,
    available: () => true,
    async search(input) {
      calls.search.push(input);
      const words = input.query
        .toLowerCase()
        .split(/\s+/)
        .filter((word) => word !== "");
      const matching = catalog.filter((fake) => {
        const title = fake.title.toLowerCase();
        return words.some((word) => title.includes(word));
      });
      return pageOf(matching, input);
    },
    async trending(input) {
      calls.trending.push(input);
      return pageOf(catalog, input);
    },
    async get(id, rating) {
      calls.get.push({ id, rating });
      const fake = visible(id, rating);
      return fake ? shown(fake) : null;
    },
    async media(id, size, rating) {
      calls.media.push({ id, size, rating });
      if (!visible(id, rating)) return null;
      return { body: tinyGif(), contentType: "image/gif" };
    },
  };
  return provider;
}
