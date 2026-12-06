/** Subjects, threading headers and the quoted text of replies and forwards. */

import type { MailAddress, MailMessage } from "../mail";

/** Reply prefixes in the languages people write: Re, Res, AW, SV, Antw. */
const ALREADY_A_REPLY = /^\s*(re|res|aw|sv|antw)\s*:/i;
/** Forward prefixes: Fw, Fwd, Enc, TR, WG, RV. */
const ALREADY_A_FORWARD = /^\s*(fwd?|enc|tr|wg|rv)\s*:/i;

function prefixed(subject: string, original: string, already: RegExp, prefix: string): string {
  const base = subject.trim() || original.trim();
  return already.test(base) ? base : `${prefix} ${base}`;
}

export const replySubject = (subject: string, original: string): string =>
  prefixed(subject, original, ALREADY_A_REPLY, "Re:");

export const forwardSubject = (subject: string, original: string): string =>
  prefixed(subject, original, ALREADY_A_FORWARD, "Fwd:");

/** How many references a reply carries at most. */
const MAX_REFERENCES = 20;

/** `In-Reply-To` and `References`: the original's references, then its Message-ID, the last 20. */
export function replyHeaders(original: Pick<MailMessage, "messageIdHeader" | "references">): {
  inReplyTo?: string;
  references?: string[];
} {
  const id = original.messageIdHeader;
  const earlier = original.references ?? [];
  if (!id) return earlier.length > 0 ? { references: earlier } : {};
  const references = [...earlier.filter((reference) => reference !== id), id];
  return { inReplyTo: id, references: references.slice(-MAX_REFERENCES) };
}

const written = (address: MailAddress | null): string => {
  if (!address) return "";
  return address.name ? `${address.name} <${address.address}>` : address.address;
};

/** The new text with the forwarded message quoted below it. */
export function forwardBody(text: string, original: MailMessage): string {
  const header = [
    "---------- Forwarded message ----------",
    `From: ${written(original.from)}`,
    `Date: ${original.date}`,
    `Subject: ${original.subject}`,
    `To: ${original.to.map(written).join(", ")}`,
  ];
  if (original.cc.length > 0) header.push(`Cc: ${original.cc.map(written).join(", ")}`);
  return [text.trimEnd(), header.join("\n"), original.text].join("\n\n");
}
