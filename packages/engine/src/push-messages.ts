/**
 * Push notification text (ADR 0035). The one documented exception to "server strings in English": the phone shows it
 * as is, so it is written in the device's language (from the locale the app registered).
 *
 * Short and friendly. Never internal names (the router's or the judge's model, vendors, tools): only the agent's or
 * the person's own name and what they wrote. A high-risk approval only says to open the app: it is never approved
 * from the notification.
 *
 * The input and the language live in `./push-text/input.ts`, each kind's words in `./push-text/render.ts`, the
 * strings in `./push/messages`.
 */
import { pushStrings } from "./push/messages";

export { PUSH_BODY_MAX, PUSH_TITLE_MAX, type PushLocale, type PushTextInput, pushLocale } from "./push-text/input";
export { renderPush } from "./push-text/render";
export { pushStrings };
