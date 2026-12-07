/**
 * A bounded map for what the server remembers of GIPHY: reading a key makes it the newest, an entry older than
 * `ttlMs` reads as missing (and is dropped), and past `capacity` the entry read or written longest ago goes.
 */
export class RecentMap<V> {
  private readonly items = new Map<string, { value: V; savedAt: number }>();

  constructor(
    private readonly capacity: number,
    private readonly ttlMs: number,
    private readonly clock: () => number,
  ) {}

  get(key: string): V | undefined {
    const item = this.items.get(key);
    if (item === undefined) return undefined;
    // Taken out and put back last: a Map keeps insertion order, so the first key is always the stalest.
    this.items.delete(key);
    if (this.clock() - item.savedAt > this.ttlMs) return undefined;
    this.items.set(key, item);
    return item.value;
  }

  set(key: string, value: V): void {
    this.items.delete(key);
    this.items.set(key, { value, savedAt: this.clock() });
    if (this.items.size <= this.capacity) return;
    const stalest = this.items.keys().next();
    if (!stalest.done) this.items.delete(stalest.value);
  }

  delete(key: string): void {
    this.items.delete(key);
  }
}
