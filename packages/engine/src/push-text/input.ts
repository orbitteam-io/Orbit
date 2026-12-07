import { type AppLocale, appLocale } from "@cyryx-orbit/i18n/locale";

export type PushLocale = AppLocale;

export const PUSH_TITLE_MAX = 80;
export const PUSH_BODY_MAX = 180;

/** The first language of the app among these tags (`pt_PT` → pt-BR, `ja-JP` → ja), else English. */
export function pushLocale(...tags: (string | null | undefined)[]): PushLocale {
  return appLocale(tags, true) ?? "en";
}

export interface PushTextInput {
  /** Notification kind. */
  kind: string;
  /** In "Esperando você". */
  waiting: boolean;
  /** Who did it: the agent's or the person's name. */
  actorName?: string | null;
  actorType?: "user" | "agent" | null;
  /** Channel, thread, topic, mission or routine name. */
  label?: string | null;
  /** Title of the thing (approval, mission, routine, topic). */
  title?: string | null;
  /** `join_request` from a member's suggestion (ADR 0090): who suggested. */
  suggestedBy?: string | null;
  /** Snippet of what was said. */
  text?: string | null;
  /** No words of its own (`pushStandIn`): a reply cut before it wrote any (`cut`), work moved on its own (`moved`). */
  standIn?: "cut" | "moved" | null;
  /** A body the server wrote, in English: the snippet on an English device, where `text` is null. */
  serverText?: string | null;
  /** A GIF or a sticker with no words (ADR 0091), or a voice message (ADR 0100): the push says so in place of the snippet. */
  media?: "gif" | "sticker" | "voice" | null;
  /** An approval of a production, irreversible or external action. */
  highRisk?: boolean;
  /** The routine that asked for an approval while nobody watched (ADR 0053 §8): the push says so. */
  routine?: string | null;
  /** `browser_handoff`: the agent's screen it is on, when not its browser. */
  screen?: string | null;
  /** `browser_handoff` still unanswered an hour later: the title says the agent still needs them. */
  reminder?: boolean;
  /** One reminder for all the person left unread: how many things still wait, this one included (`latest.still`). */
  still?: number | null;
  /** `usage_limit`: what happened (`latest.statusTo`) and the share of the limit used. */
  status?: string | null;
  percent?: number | null;
  /** `widget_failed`: its coded reason (ADR 0135 §6); `agent_reported` sends the agent's words in `text`. */
  reason?: string | null;
  /** The workspace is personal (ADR 0159): the words for one person and their agents, where a team's would differ. */
  personal?: boolean;
}

/** Text on one line, at most `max` characters, a cut one ending in "…". */
export function oneLine(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= max) return line;
  return `${line.slice(0, max - 1).trimEnd()}…`;
}
