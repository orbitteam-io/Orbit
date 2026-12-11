import type { Database } from "@cyryx-orbit/db";
import { type ChromeLinkIdentity, chromeLinkLive, chromeLinkOfToken } from "./links";
import {
  CHROME_CLOSE,
  type ChromeAnswer,
  type ChromeCommand,
  type ChromeImage,
  type ChromeTab,
  type FromExtension,
  type ToExtension,
  tabsOf,
} from "./protocol";

/**
 * The extensions connected to this process (ADR 0277 §4): who each is, the tabs its person shared, and the calls
 * waiting on its answers. One socket per link: a second one for the same link replaces the first.
 */

export interface ChromeConnection {
  send(text: string): void;
  close(code: number, reason: string): void;
}

/** One socket, from open to close. */
export interface ChromeSocket {
  conn: ChromeConnection;
  identity: ChromeLinkIdentity | null;
  tabs: ChromeTab[];
  helloTimer: ReturnType<typeof setTimeout> | null;
  closed: boolean;
}

export interface ChromeLiveLink {
  linkId: string;
  name: string;
  tabs: ChromeTab[];
}

export type ChromeCall =
  | { kind: "batch"; tabId: string; commands: ChromeCommand[]; agent: string }
  | { kind: "capture"; tabId: string };

export interface ChromeHub {
  open(conn: ChromeConnection): ChromeSocket;
  message(socket: ChromeSocket, raw: string | Buffer): Promise<void>;
  close(socket: ChromeSocket): void;
  /** The person's live extensions in a workspace, with their shared tabs. */
  linksOf(orgId: string, userId: string): ChromeLiveLink[];
  /** Whether anyone in the workspace has a live extension here (a cheap check before reading who asked). */
  anyIn(orgId: string): boolean;
  batch(
    linkId: string,
    call: Extract<ChromeCall, { kind: "batch" }>,
    opts?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<ChromeAnswer[]>;
  capture(linkId: string, tabId: string, opts?: { signal?: AbortSignal }): Promise<ChromeImage | null>;
  /** A removed link: its socket closes now. */
  revoke(linkId: string): void;
}

export class ChromeUnreachableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ChromeUnreachableError";
  }
}

const HELLO_MS = 10_000;
const DEFAULT_CALL_MS = 120_000;
const MAX_FRAME = 16 * 1024 * 1024;

/** What a page kept from the extension becomes (a Second Brain note, ADR 0310 §2); absent: refused. */
export type ChromeKeep = (
  identity: ChromeLinkIdentity,
  page: { url: string; title: string; note?: string },
) => Promise<void>;

export function createChromeHub(deps: { db: Database; helloMs?: number; keep?: ChromeKeep }): ChromeHub {
  const live = new Map<string, ChromeSocket>();
  const pending = new Map<
    string,
    { linkId: string; resolve: (v: FromExtension & { t: "answer" }) => void; reject: (e: Error) => void }
  >();
  let seq = 0;

  const send = (s: ChromeSocket, frame: ToExtension) => {
    if (!s.closed) s.conn.send(JSON.stringify(frame));
  };
  const end = (s: ChromeSocket, code: number, reason: string) => {
    if (s.closed) return;
    s.conn.close(code, reason);
    drop(s);
  };
  function drop(s: ChromeSocket) {
    s.closed = true;
    if (s.helloTimer) clearTimeout(s.helloTimer);
    const id = s.identity?.linkId;
    if (!id || live.get(id) !== s) return;
    live.delete(id);
    for (const [key, p] of pending) {
      if (p.linkId !== id) continue;
      pending.delete(key);
      p.reject(new ChromeUnreachableError("The person's browser disconnected"));
    }
  }

  async function hello(s: ChromeSocket, frame: Extract<FromExtension, { t: "hello" }>) {
    let identity: ChromeLinkIdentity;
    try {
      identity = await chromeLinkOfToken(deps.db, String(frame.token ?? ""));
    } catch (error) {
      const unlinked = error instanceof Error && error.name === "UnauthorizedError";
      send(s, { t: "bye", reason: error instanceof Error ? error.message : "refused" });
      end(s, unlinked ? CHROME_CLOSE.unlinked : CHROME_CLOSE.closed, "refused");
      return;
    }
    if (s.closed) return;
    if (s.helloTimer) clearTimeout(s.helloTimer);
    s.helloTimer = null;
    const before = live.get(identity.linkId);
    if (before && before !== s) end(before, CHROME_CLOSE.replaced, "replaced");
    s.identity = identity;
    s.tabs = tabsOf(frame.tabs);
    live.set(identity.linkId, s);
    send(s, { t: "welcome", linkId: identity.linkId });
  }

  async function call(linkId: string, frame: ToExtension & { id: string }, timeoutMs: number, signal?: AbortSignal) {
    const s = live.get(linkId);
    if (!s) throw new ChromeUnreachableError("The person's browser isn't connected to this server right now");
    // A link removed in another process (or a moment ago) stops here, before its tab is touched.
    if (!(await chromeLinkLive(deps.db, linkId))) {
      end(s, CHROME_CLOSE.unlinked, "removed");
      throw new ChromeUnreachableError("The person removed this browser from Orbit");
    }
    // It may have gone while the link was read.
    if (s.closed || live.get(linkId) !== s) throw new ChromeUnreachableError("The person's browser disconnected");
    return new Promise<FromExtension & { t: "answer" }>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(frame.id);
        reject(new ChromeUnreachableError("The person's browser didn't answer in time"));
      }, timeoutMs);
      const settle = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", aborted);
      };
      const aborted = () => {
        settle();
        pending.delete(frame.id);
        reject(new Error("stopped"));
      };
      signal?.addEventListener("abort", aborted, { once: true });
      pending.set(frame.id, {
        linkId,
        resolve: (v) => {
          settle();
          resolve(v);
        },
        reject: (e) => {
          settle();
          reject(e);
        },
      });
      send(s, frame);
    });
  }

  return {
    open(conn) {
      const s: ChromeSocket = { conn, identity: null, tabs: [], helloTimer: null, closed: false };
      s.helloTimer = setTimeout(() => end(s, CHROME_CLOSE.quiet, "no hello"), deps.helloMs ?? HELLO_MS);
      return s;
    },

    async message(s, raw) {
      if (s.closed) return;
      const text = typeof raw === "string" ? raw : raw.toString("utf8");
      if (text.length > MAX_FRAME) return end(s, CHROME_CLOSE.closed, "too large");
      let frame: FromExtension;
      try {
        frame = JSON.parse(text) as FromExtension;
      } catch {
        return end(s, CHROME_CLOSE.closed, "not JSON");
      }
      if (!frame || typeof frame !== "object") return;
      if (!s.identity) {
        if (frame.t === "hello") await hello(s, frame);
        return;
      }
      switch (frame.t) {
        case "tabs":
          s.tabs = tabsOf(frame.tabs);
          return;
        case "ping":
          return send(s, { t: "pong" });
        case "keep": {
          const id = String(frame.id ?? "").slice(0, 64);
          const identity = s.identity;
          try {
            if (!deps.keep) throw new Error("not_here");
            await deps.keep(identity, {
              url: String(frame.url ?? "").slice(0, 2_000),
              title: String(frame.title ?? "").slice(0, 200),
              note: typeof frame.note === "string" ? frame.note.slice(0, 5_000) : undefined,
            });
            return send(s, { t: "kept", id, ok: true });
          } catch (error) {
            const code = (error as { code?: unknown }).code;
            return send(s, { t: "kept", id, ok: false, error: typeof code === "string" ? code : "failed" });
          }
        }
        case "answer": {
          const p = pending.get(String(frame.id));
          // Only the socket a call was sent to answers it.
          if (!p || p.linkId !== s.identity.linkId) return;
          pending.delete(String(frame.id));
          p.resolve(frame);
          return;
        }
      }
    },

    close(s) {
      drop(s);
    },

    linksOf(orgId, userId) {
      const out: ChromeLiveLink[] = [];
      for (const s of live.values()) {
        const id = s.identity;
        if (id && id.orgId === orgId && id.userId === userId)
          out.push({ linkId: id.linkId, name: id.name, tabs: s.tabs });
      }
      return out;
    },

    anyIn(orgId) {
      for (const s of live.values()) if (s.identity?.orgId === orgId) return true;
      return false;
    },

    async batch(linkId, c, opts = {}) {
      const id = `c${++seq}`;
      const seconds = c.commands.reduce((n, x) => n + x.timeoutSeconds, 0);
      const answer = await call(
        linkId,
        { t: "batch", id, tabId: c.tabId, commands: c.commands, agent: c.agent },
        opts.timeoutMs ?? Math.min(DEFAULT_CALL_MS * 5, (seconds + 15) * 1000),
        opts.signal,
      );
      if (answer.error) return [{ ok: false, text: answer.error }];
      return Array.isArray(answer.answers) ? answer.answers : [];
    },

    async capture(linkId, tabId, opts = {}) {
      const id = `c${++seq}`;
      const answer = await call(linkId, { t: "capture", id, tabId }, 45_000, opts.signal).catch(() => null);
      return answer?.image ?? null;
    },

    revoke(linkId) {
      const s = live.get(linkId);
      if (s) end(s, CHROME_CLOSE.unlinked, "removed");
    },
  };
}
