/**
 * The extension's copy of what it and the server say over `/api/chrome/v1/socket` (ADR 0277 §4). The server's is
 * `packages/engine/src/chrome/protocol.ts`: change both, and raise `CHROME_PROTOCOL` when a side must know the other
 * changed. Kept as a copy so the extension builds alone, without the engine.
 */

export const CHROME_PROTOCOL = 1;

export interface ChromeTab {
  id: string;
  title: string;
  url: string;
}

export interface ChromeCommand {
  command: string;
  args: string[];
  timeoutSeconds: number;
  tolerate?: boolean;
}

export type ChromeAnswer = { ok: true; data: unknown } | { ok: false; text: string };

export interface ChromeImage {
  data: string;
  width: number;
  height: number;
  viewport: { width: number; height: number };
}

export type FromExtension =
  | { t: "hello"; token: string; version: number; browser?: string; tabs: ChromeTab[] }
  | { t: "tabs"; tabs: ChromeTab[] }
  | { t: "answer"; id: string; answers?: ChromeAnswer[]; image?: ChromeImage | null; error?: string }
  | { t: "ping" }
  /** "Save to Brain": the person keeps the page they are on in their Second Brain (ADR 0310 §2). */
  | { t: "keep"; id: string; url: string; title: string; note?: string };

export type ToExtension =
  | { t: "welcome"; linkId: string }
  /** The answer to `keep`: kept, or the reason it wasn't. */
  | { t: "kept"; id: string; ok: boolean; error?: string }
  | { t: "batch"; id: string; tabId: string; commands: ChromeCommand[]; agent: string }
  | { t: "capture"; id: string; tabId: string }
  | { t: "pong" }
  | { t: "bye"; reason: string };

export const CHROME_CLOSE = { unlinked: 4401, closed: 4403, replaced: 4409, quiet: 4408 } as const;
