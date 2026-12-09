/**
 * What Orbit's Chrome extension and the server say over `/api/chrome/v1/socket` (ADR 0277 §4): one JSON object per
 * frame. The extension keeps its own copy of these shapes (`apps/extension/src/protocol.ts`): change both, and raise
 * `CHROME_PROTOCOL` when a side must know the other changed.
 */

export const CHROME_PROTOCOL = 1;

/** A tab the person shared, as the extension reports it. */
export interface ChromeTab {
  /** Chrome's own tab id, as text. */
  id: string;
  title: string;
  url: string;
}

/** One command for a tab, in the agent browser's command set (`BrowserBatchCommand`). */
export interface ChromeCommand {
  command: string;
  args: string[];
  timeoutSeconds: number;
  tolerate?: boolean;
}

export type ChromeAnswer = { ok: true; data: unknown } | { ok: false; text: string };

export type FromExtension =
  | { t: "hello"; token: string; version: number; browser?: string; tabs: ChromeTab[] }
  | { t: "tabs"; tabs: ChromeTab[] }
  | { t: "answer"; id: string; answers?: ChromeAnswer[]; image?: ChromeImage | null; error?: string }
  | { t: "ping" }
  /** "Save to Brain": the person keeps the page they are on in their Second Brain (ADR 0310 §2). */
  | { t: "keep"; id: string; url: string; title: string; note?: string };

export interface ChromeImage {
  /** JPEG, base64. */
  data: string;
  width: number;
  height: number;
  viewport: { width: number; height: number };
}

export type ToExtension =
  | { t: "welcome"; linkId: string }
  /** The answer to `keep`: kept, or the reason it wasn't. */
  | { t: "kept"; id: string; ok: boolean; error?: string }
  | {
      t: "batch";
      id: string;
      tabId: string;
      commands: ChromeCommand[];
      /** Who acts, for the panel's line ("Nova is working in this tab"). */
      agent: string;
    }
  | { t: "capture"; id: string; tabId: string }
  | { t: "pong" }
  | { t: "bye"; reason: string };

/** Close codes the extension reads: it asks to connect again on `CHROME_CLOSE.unlinked`. */
export const CHROME_CLOSE = { unlinked: 4401, closed: 4403, replaced: 4409, quiet: 4408 } as const;

const MAX_TABS = 50;
const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/** Shared tabs from a frame, bounded and cleaned (anything else is dropped). */
export function tabsOf(v: unknown): ChromeTab[] {
  if (!Array.isArray(v)) return [];
  const out: ChromeTab[] = [];
  for (const t of v.slice(0, MAX_TABS)) {
    if (!t || typeof t !== "object") continue;
    const r = t as Record<string, unknown>;
    const id = typeof r.id === "number" ? String(r.id) : text(r.id, 32);
    const url = text(r.url, 2048);
    if (!/^\d+$/.test(id) || !/^https?:\/\//i.test(url)) continue;
    out.push({ id, title: text(r.title, 300), url });
  }
  return out;
}
