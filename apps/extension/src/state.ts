/** What the extension keeps, and the messages between its panel and its worker. */

export const DEFAULT_SERVER = "https://app.orbitteam.io";

/** Kept across restarts (`chrome.storage.local`). The token is this browser's link to one person in one workspace. */
export interface Linked {
  server: string;
  token?: string;
  linkId?: string;
  org?: { id: string; name: string };
  person?: string;
}

export type SocketStatus = "off" | "connecting" | "on";

/** Kept while the browser runs (`chrome.storage.session`). */
export interface Live {
  status: SocketStatus;
  /** Tabs shared with agents, by tab id. */
  shared: Record<string, { title: string; url: string }>;
  /** The last agent at work, for the panel's line. */
  activity: { tabId: number; agent: string; at: number } | null;
  /** Why the last connect or pairing failed, in the panel's words. */
  problem: string | null;
}

export type PanelAsk =
  | { t: "state" }
  | { t: "connect" }
  | { t: "server"; url: string }
  | { t: "share"; tabId: number }
  | { t: "stop"; tabId: number }
  | { t: "unlink" }
  /** "Save to Brain": the page in the person's Second Brain, with a line of their own. */
  | { t: "keep"; url: string; title: string; note?: string };

export interface PanelState {
  linked: Linked;
  live: Live;
}

export async function readLinked(): Promise<Linked> {
  const got = await chrome.storage.local.get("linked");
  const l = got.linked as Linked | undefined;
  return l && typeof l.server === "string" ? l : { server: DEFAULT_SERVER };
}

export async function writeLinked(l: Linked) {
  await chrome.storage.local.set({ linked: l });
}

export const EMPTY_LIVE: Live = { status: "off", shared: {}, activity: null, problem: null };

export async function readLive(): Promise<Live> {
  const got = await chrome.storage.session.get("live");
  return { ...EMPTY_LIVE, ...((got.live as Partial<Live> | undefined) ?? {}) };
}

export async function patchLive(p: Partial<Live>): Promise<Live> {
  const before = await readLive();
  const next = { ...before, ...p };
  // An unchanged write would still wake every listener (the panel reads the state again on each).
  if (JSON.stringify(next) !== JSON.stringify(before)) await chrome.storage.session.set({ live: next });
  return next;
}

/** A server address as typed, cleaned: https, or http on this computer only. Null when it isn't one. */
export function serverOf(input: string): string | null {
  let text = input.trim();
  if (!text) return null;
  if (!/^[a-z]+:\/\//i.test(text)) text = `https://${text}`;
  try {
    const u = new URL(text);
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
    return u.origin;
  } catch {
    return null;
  }
}

/** The code in the page the server opens once this browser may link (`/chrome/connected#code=…`). */
export function codeOf(url: string, server: string): string | null {
  if (!url.startsWith(`${server}/chrome/connected#`)) return null;
  const hash = new URLSearchParams(url.slice(url.indexOf("#") + 1));
  const code = hash.get("code");
  return code && /^[A-Za-z0-9_-]{16,128}$/.test(code) ? code : null;
}
