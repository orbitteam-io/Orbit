/**
 * Fingerprints of what a run read from private data, so an address that copies it can be refused without the
 * text itself being kept. Winnowing (Schleimer, Wilkerson and Aiken, 2003) picks the prints; Bloom filters hold
 * them.
 */

import { foldText } from "./addresses";

/** A copied run must be at least this long: longer than a word, a date or the start of an id. */
const WINDOW = 24;
/** Characters per hashed gram. */
const GRAM = 20;
/** Grams in one window: any `WINDOW` characters in a row contain this many, so both texts keep one of them. */
const GRAMS_PER_WINDOW = WINDOW - GRAM + 1;

/** A polynomial rolling hash over `GRAM` characters, 32 bits, with the given base. */
class RollingHash {
  private value = 0;
  private readonly leaving: number;
  constructor(private readonly base: number) {
    let power = 1;
    for (let i = 0; i < GRAM; i++) power = Math.imul(power, base);
    this.leaving = power;
  }
  /** Takes `entering` in and, once the gram is full, `exiting` out. */
  roll(entering: number, exiting?: number): number {
    this.value = (Math.imul(this.value, this.base) + entering) | 0;
    if (exiting !== undefined) this.value = (this.value - Math.imul(exiting, this.leaving)) | 0;
    return this.value;
  }
}

/** A 32-bit finalizer that spreads every input bit over the output. */
function avalanche(value: number): number {
  let h = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Calls `keep` with the two hashes of the gram chosen in each window of the folded text: the smallest first hash,
 * the rightmost on a tie, skipping a gram already chosen for the window before. The choice depends on the window's
 * grams alone, so a shared window gives a shared print. `keep` returns true to stop early.
 */
function winnow(text: string, keep: (first: number, second: number) => boolean): void {
  const folded = foldText(text);
  if (folded.length < WINDOW) return;
  const first = new RollingHash(0x01000193);
  const second = new RollingHash(0x5bd1e995);
  const firsts = new Uint32Array(GRAMS_PER_WINDOW);
  const seconds = new Uint32Array(GRAMS_PER_WINDOW);
  let previous = -1;
  for (let i = 0; i < folded.length; i++) {
    const entering = folded.charCodeAt(i);
    const exiting = i >= GRAM ? folded.charCodeAt(i - GRAM) : undefined;
    const h1 = first.roll(entering, exiting);
    const h2 = second.roll(entering, exiting);
    const gram = i - GRAM + 1;
    if (gram < 0) continue;
    const slot = gram % GRAMS_PER_WINDOW;
    firsts[slot] = avalanche(h1);
    seconds[slot] = avalanche(h2 ^ 0x9e3779b9);
    if (gram < GRAMS_PER_WINDOW - 1) continue;
    let chosen = gram;
    for (let other = gram - 1; other > gram - GRAMS_PER_WINDOW; other--) {
      if ((firsts[other % GRAMS_PER_WINDOW] ?? 0) < (firsts[chosen % GRAMS_PER_WINDOW] ?? 0)) chosen = other;
    }
    if (chosen === previous) continue;
    previous = chosen;
    if (keep(firsts[chosen % GRAMS_PER_WINDOW] ?? 0, seconds[chosen % GRAMS_PER_WINDOW] ?? 0)) return;
  }
}

/** Bits a filter gives each print, and bits a print sets: about 5 wrong matches in 100 million lookups. */
const BITS_PER_PRINT = 48;
const BITS_SET = 10;
/** Words of the first filter. */
const FIRST_FILTER_WORDS = 256;

/** One Bloom filter over 32-bit words, a power of two of them. */
class BloomFilter {
  readonly words: Uint32Array;
  private readonly mask: number;
  constructor(size: number) {
    this.words = new Uint32Array(size);
    this.mask = size * 32 - 1;
  }
  private bit(first: number, second: number, probe: number): number {
    return avalanche(first + Math.imul(probe, second)) & this.mask;
  }
  set(first: number, second: number): void {
    for (let probe = 0; probe < BITS_SET; probe++) {
      const bit = this.bit(first, second, probe);
      this.words[bit >>> 5] = (this.words[bit >>> 5] ?? 0) | (1 << (bit & 31));
    }
  }
  has(first: number, second: number): boolean {
    for (let probe = 0; probe < BITS_SET; probe++) {
      const bit = this.bit(first, second, probe);
      if (((this.words[bit >>> 5] ?? 0) & (1 << (bit & 31))) === 0) return false;
    }
    return true;
  }
}

/**
 * What a run read from private data, as prints in Bloom filters: checking an address costs the address's length,
 * not all the run read. Each new filter doubles the last, up to `maxBytes` in all; past that the newest takes every
 * further print, so a run that read more refuses more addresses wrongly, never fewer.
 */
export class TextPrints {
  private readonly filters: BloomFilter[] = [];
  /** Prints the newest filter still has room for. */
  private room = 0;
  /** Bytes the filters take. */
  bytes = 0;

  constructor(private readonly maxBytes: number) {}

  add(text: string): void {
    winnow(text, (first, second) => {
      if (!this.holds(first, second)) {
        if (this.room === 0) this.addFilter();
        this.filters.at(-1)?.set(first, second);
        this.room -= 1;
      }
      return false;
    });
  }

  /**
   * True whenever `WINDOW` characters in a row of `text` (any case, any spacing) appear in a text added, and now
   * and then for a shared gram or a filter's false match.
   */
  copiedIn(text: string): boolean {
    let found = false;
    winnow(text, (first, second) => {
      found = this.holds(first, second);
      return found;
    });
    return found;
  }

  private holds(first: number, second: number): boolean {
    return this.filters.some((filter) => filter.has(first, second));
  }

  private addFilter(): void {
    const size = this.filters.length === 0 ? FIRST_FILTER_WORDS : (this.filters.at(-1)?.words.length ?? 0) * 2;
    if (this.filters.length > 0 && this.bytes + size * 4 > this.maxBytes) {
      this.room = Number.POSITIVE_INFINITY;
      return;
    }
    this.filters.push(new BloomFilter(size));
    this.bytes += size * 4;
    this.room = Math.floor((size * 32) / BITS_PER_PRINT);
  }
}
