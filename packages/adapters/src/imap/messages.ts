/** Message summaries from IMAP metadata, and whole messages from their MIME source. */

import type { MessageStructureObject } from "imapflow";
import { type AddressObject, simpleParser } from "mailparser";
import type { MailMessage, MailSummary } from "../mail";
import { encodeMessageId, MAX_TEXT_CHARS } from "./ids";
import { addressesOf, listAttachments, mailHtmlText, snippetOf, toAddress, toAddresses } from "./structure";

type EnvelopeAddress = { name?: string; address?: string };

export interface ImapMessageMeta {
  uid: number;
  flags: string[];
  envelope?: {
    date?: Date | string;
    subject?: string;
    messageId?: string;
    from?: EnvelopeAddress[];
    to?: EnvelopeAddress[];
    cc?: EnvelopeAddress[];
  };
  internalDate?: Date | string;
  bodyStructure?: MessageStructureObject;
}

/** The first of `values` that is a valid date, as ISO text; the epoch when none is. */
function firstDate(...values: (Date | string | undefined)[]): string {
  for (const value of values) {
    if (!value) continue;
    const date = value instanceof Date ? value : new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return new Date(0).toISOString();
}

const flagged = (flags: string[], flag: string): boolean => {
  const wanted = flag.toLowerCase();
  return flags.some((one) => one.toLowerCase() === wanted);
};

export function summaryFromMeta(
  meta: ImapMessageMeta,
  folder: string,
  uidValidity: number,
  snippetText: string,
): MailSummary {
  const envelope = meta.envelope ?? {};
  return {
    id: encodeMessageId({ folder, uidValidity, uid: meta.uid }),
    folder,
    from: toAddress(envelope.from?.[0]),
    to: toAddresses(envelope.to),
    cc: toAddresses(envelope.cc),
    subject: envelope.subject ?? "",
    date: firstDate(envelope.date, meta.internalDate),
    snippet: snippetOf(snippetText),
    unread: !flagged(meta.flags, "\\Seen"),
    flagged: flagged(meta.flags, "\\Flagged"),
    hasAttachments: listAttachments(meta.bodyStructure).length > 0,
  };
}

const capped = (text: string): string =>
  text.length <= MAX_TEXT_CHARS ? text : `${text.slice(0, MAX_TEXT_CHARS)}\n[…truncated]`;

const ADDRESS_IN_TEXT = /[^\s<>"',;:]+@[^\s<>"',;:]+\.[^\s<>"',;:]+/g;

/** `Delivered-To` and `X-Original-To`, parsed or as text, once or repeated, in lower case. */
function deliveredTo(headers: Map<string, unknown>): { deliveredTo?: string[] } {
  const found = new Set<string>();
  const read = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const one of value) read(one);
      return;
    }
    if (typeof value === "string") {
      for (const address of value.match(ADDRESS_IN_TEXT) ?? []) found.add(address.toLowerCase());
      return;
    }
    if (value !== null && typeof value === "object" && "value" in value) {
      for (const address of addressesOf(value as AddressObject)) found.add(address.address);
    }
  };
  read(headers.get("delivered-to"));
  read(headers.get("x-original-to"));
  return found.size === 0 ? {} : { deliveredTo: Array.from(found) };
}

/** A message from its full MIME source. Attachments come from the IMAP structure, their ids being part numbers. */
export async function parseMessage(
  source: Uint8Array,
  meta: ImapMessageMeta,
  folder: string,
  uidValidity: number,
): Promise<MailMessage> {
  const parsed = await simpleParser(Buffer.from(source), { skipImageLinks: true, skipTextToHtml: true });
  // The HTML part when there is one: it is what people see, and a plain part may say something else (hidden
  // instructions). Mail with no HTML falls back to the parser's text.
  const body = typeof parsed.html === "string" ? mailHtmlText(parsed.html) : (parsed.text ?? "");
  const text = capped(body.replace(/\r\n/g, "\n").trim());
  const { references: rawReferences } = parsed;
  const references = rawReferences
    ? (Array.isArray(rawReferences) ? rawReferences : rawReferences.split(/\s+/)).filter(Boolean)
    : undefined;
  const attachments = listAttachments(meta.bodyStructure);
  const summary = summaryFromMeta(meta, folder, uidValidity, text);
  return {
    ...summary,
    from: addressesOf(parsed.from)[0] ?? summary.from,
    to: parsed.to ? addressesOf(parsed.to) : summary.to,
    cc: parsed.cc ? addressesOf(parsed.cc) : summary.cc,
    subject: parsed.subject ?? summary.subject,
    date: parsed.date ? firstDate(parsed.date) : summary.date,
    hasAttachments: attachments.length > 0,
    text,
    replyTo: addressesOf(parsed.replyTo),
    ...deliveredTo(parsed.headers),
    ...(parsed.messageId ? { messageIdHeader: parsed.messageId } : {}),
    ...(references?.length ? { references } : {}),
    attachments,
  };
}
