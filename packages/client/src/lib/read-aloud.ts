import type { Message } from "../api/types";

/**
 * Listen on an agent's reply (ADR 0273): the server reads it aloud in the app's language, when it has a voice for it.
 * Shared by the web and the phone.
 */

/**
 * The language Listen asks for: the app's own when the server speaks it, else one of the same base language
 * (`pt` for `pt-BR`), else none, and Listen isn't offered.
 */
export function readAloudLanguage(appLanguage: string, languages: readonly string[] | undefined): string | null {
  if (!languages?.length || !appLanguage) return null;
  const want = appLanguage.toLowerCase();
  const exact = languages.find((l) => l.toLowerCase() === want);
  if (exact) return exact;
  const base = want.split(/[-_]/)[0];
  return languages.find((l) => l.toLowerCase().split(/[-_]/)[0] === base) ?? null;
}

/** Whether a message is one Listen reads: an agent's, sent, with words. */
export const listenable = (m: Pick<Message, "author" | "local" | "body">) =>
  m.author.type === "agent" && !m.local && m.body.trim() !== "";

/** Where the reading plays from. `base` is the server for the phone app (`""` on the web: the same origin). */
export function readAloudUrl(orgId: string, messageId: string, language: string, base = "") {
  const path = `/api/app/organizations/${encodeURIComponent(orgId)}/messages/${encodeURIComponent(messageId)}/audio`;
  return `${base.replace(/\/+$/, "")}${path}?language=${encodeURIComponent(language)}`;
}
