import { appAuthorOf } from "../integrations/author";
import { type MessageMedia, mediaOf } from "../media";
import { voiceOf } from "./voice";

/**
 * What a last-message preview needs to show a server-written body in the reader's language (the same
 * `meta` keys the chat reads: `bodyCode`/`bodyParams`, a cut-off run's notes, memory lines, why an
 * agent has no AI, a GIF or a sticker), or null for a plain message. Long texts are cut: a preview is one line.
 */
export interface PreviewMeta {
  bodyCode?: string;
  bodyParams?: Record<string, unknown>;
  interrupted?: { text: string };
  brainInterrupted?: { brain?: string; code?: string; text: string; tools?: string[] };
  memoryUpdates?: { action: string; text: string }[];
  noAi?: { reason: string; own?: string; computer?: string; why?: string };
  /** What a computer brain's wait is on, and a usage wait's state: the chat's words depend on them. */
  brainUnavailable?: Record<string, unknown>;
  usageWait?: Record<string, unknown>;
  /** A GIF or a sticker (ADR 0091), as `meta.media`: a message of only that has no text to preview. */
  media?: MessageMedia;
  /** A voice message with nothing typed beside it (ADR 0100): its length, never its words. */
  voice?: { durationMs: number };
  /** An integration app's message (ADR 0251): the line names the app, which no directory lists. */
  app?: { name: string };
}

/** What a GitHub event's line says (`chat.notice.github.*`): the refs the apps word it by. */
const GITHUB_LINE_REFS = ["event", "item", "state", "who", "number", "repo", "agent", "asker", "answerFor"] as const;

/** Memory lines a preview shows at most. */
const MEMORY_LINES = 3;

/** One line of at most `max` chars (a preview's text). */
function oneLine(text: string, max = 200): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  return `${line.slice(0, max - 1).trimEnd()}…`;
}

const lineOf = (value: unknown) => (typeof value === "string" ? oneLine(value) : null);
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object";
const text = (value: unknown): value is string => typeof value === "string";

/** Why an agent has no AI: the reason, and the details the chat's words need. */
function noAiOf(stored: Record<string, unknown> | undefined): PreviewMeta["noAi"] | undefined {
  if (!text(stored?.reason)) return undefined;
  const noAi: NonNullable<PreviewMeta["noAi"]> = { reason: stored.reason };
  if (text(stored.own)) noAi.own = stored.own;
  // Which computer only means something beside whose account it is.
  if (text(stored.own) && text(stored.computer)) noAi.computer = stored.computer;
  if (text(stored.why)) noAi.why = stored.why;
  return noAi;
}

/** A computer brain's cut-off turn: its notes as one line, which brain, why, and the tools it was using. */
function brainInterruptedOf(stored: unknown): PreviewMeta["brainInterrupted"] | undefined {
  if (!isObject(stored)) return undefined;
  const line = lineOf(stored.text);
  if (line === null) return undefined;
  const cutOff: NonNullable<PreviewMeta["brainInterrupted"]> = { text: line };
  if (text(stored.brain)) cutOff.brain = stored.brain;
  if (text(stored.code)) cutOff.code = stored.code;
  if (Array.isArray(stored.tools)) cutOff.tools = stored.tools.filter(text);
  return cutOff;
}

/** The first memory lines, each one line. */
function memoryLinesOf(stored: unknown[]): { action: string; text: string }[] {
  const lines: { action: string; text: string }[] = [];
  for (const update of stored as { action?: unknown; text?: unknown }[]) {
    if (update && text(update.action) && text(update.text))
      lines.push({ action: update.action, text: oneLine(update.text) });
  }
  return lines.slice(0, MEMORY_LINES);
}

/** A GitHub event's line as a code and its refs, so a push never quotes the server's words as the agent's. */
function githubLineOf(notice: { text?: unknown; refs?: Record<string, unknown> }): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const key of GITHUB_LINE_REFS) {
    const value = notice.refs?.[key];
    if (text(value)) params[key] = value;
  }
  const said = lineOf(notice.text);
  if (said) params.said = said;
  return params;
}

export function previewMeta(meta: Record<string, unknown> | null | undefined): PreviewMeta | null {
  if (!meta) return null;
  const out: PreviewMeta = {};
  if (text(meta.bodyCode)) out.bodyCode = meta.bodyCode;
  const media = mediaOf(meta);
  if (media) out.media = media;
  // With typed text the list shows that text, in apps that predate it too.
  const voice = voiceOf(meta);
  if (voice && !voice.text) out.voice = { durationMs: voice.durationMs };
  const app = appAuthorOf(meta);
  if (app) out.app = { name: app.name };
  if (isObject(meta.bodyParams)) out.bodyParams = meta.bodyParams;
  if (out.bodyCode === "no_ai") {
    const noAi = noAiOf(meta.noAi as Record<string, unknown> | undefined);
    if (noAi) out.noAi = noAi;
  }
  if (out.bodyCode && isObject(meta.brainUnavailable)) out.brainUnavailable = meta.brainUnavailable;
  if (out.bodyCode && isObject(meta.usageWait)) out.usageWait = meta.usageWait;
  const interrupted = isObject(meta.interrupted) ? lineOf(meta.interrupted.text) : null;
  if (interrupted !== null) out.interrupted = { text: interrupted };
  const brainInterrupted = brainInterruptedOf(meta.brainInterrupted);
  if (brainInterrupted) out.brainInterrupted = brainInterrupted;
  if (out.bodyCode === "memory" && Array.isArray(meta.memoryUpdates))
    out.memoryUpdates = memoryLinesOf(meta.memoryUpdates);
  const notice = meta.notice as { kind?: unknown; text?: unknown; refs?: Record<string, unknown> } | undefined;
  if (notice?.kind === "github_event") {
    out.bodyCode = "github_event";
    out.bodyParams = githubLineOf(notice);
  }
  return Object.keys(out).length > 0 ? out : null;
}
