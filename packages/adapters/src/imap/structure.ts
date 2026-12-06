/** Addresses, a message's parts, and the text read from them. */

import type { MessageStructureObject } from "imapflow";
import { type AddressObject, type EmailAddress, simpleParser } from "mailparser";
import type { MailAddress, MailAttachment } from "../mail";
import { htmlToText } from "../outside-text/to-text";
import { MAX_TEXT_CHARS, SNIPPET_CHARS } from "./ids";

type LooseAddress = { name?: string | null; address?: string | null };

/** An address in lower case with its trimmed name, or null when it has none. */
export function toAddress(value: LooseAddress | undefined): MailAddress | null {
  const address = value?.address?.trim().toLowerCase();
  if (!address) return null;
  const name = value?.name?.trim();
  return name ? { name, address } : { address };
}

export function toAddresses(values: LooseAddress[] | undefined): MailAddress[] {
  const out: MailAddress[] = [];
  for (const value of values ?? []) {
    const address = toAddress(value);
    if (address) out.push(address);
  }
  return out;
}

/** Every address in a parsed header, groups opened (a group's members first, then the group itself). */
export function addressesOf(value: AddressObject | AddressObject[] | undefined): MailAddress[] {
  const found: MailAddress[] = [];
  const visit = (entries: EmailAddress[]): void => {
    for (const entry of entries) {
      if (entry.group) visit(entry.group);
      const address = toAddress(entry);
      if (address) found.push(address);
    }
  };
  const objects = value === undefined ? [] : Array.isArray(value) ? value : [value];
  for (const object of objects) visit(object.value);
  return found;
}

const isForwardedMessage = (type: string): boolean => type === "message/rfc822";

/** Leaf parts that are attachments: inline images and the body's own text are not; a forwarded message is. */
export function listAttachments(structure: MessageStructureObject | undefined): MailAttachment[] {
  const found: MailAttachment[] = [];
  const visit = (node: MessageStructureObject): void => {
    const type = node.type.toLowerCase();
    const forwarded = isForwardedMessage(type);
    if (!forwarded && node.childNodes?.length) {
      for (const child of node.childNodes) visit(child);
      return;
    }
    const filename = node.dispositionParameters?.filename ?? node.parameters?.name ?? undefined;
    const disposition = node.disposition?.toLowerCase();
    const attached = forwarded || disposition === "attachment" || (Boolean(filename) && disposition !== "inline");
    if (!attached) return;
    const encodedSize = node.size ?? 0;
    // Base64 takes four characters for every three bytes.
    const size = node.encoding?.toLowerCase() === "base64" ? Math.floor((encodedSize * 3) / 4) : encodedSize;
    found.push({
      id: node.part ?? "1",
      filename: filename ?? (forwarded ? "message.eml" : "attachment"),
      contentType: type,
      size,
    });
  };
  if (structure) visit(structure);
  return found;
}

/** The part a snippet is read from: the first text/plain body part, else the first text/html one. */
export function findTextPart(structure: MessageStructureObject | undefined): MessageStructureObject | null {
  if (!structure) return null;
  let firstHtml: MessageStructureObject | null = null;
  const firstPlain = (node: MessageStructureObject): MessageStructureObject | null => {
    const type = node.type.toLowerCase();
    if (node.childNodes?.length) {
      if (isForwardedMessage(type)) return null;
      for (const child of node.childNodes) {
        const plain = firstPlain(child);
        if (plain) return plain;
      }
      return null;
    }
    if (node.disposition?.toLowerCase() === "attachment") return null;
    if (type === "text/plain") return node;
    if (type === "text/html") firstHtml ??= node;
    return null;
  };
  const part = firstPlain(structure) ?? firstHtml;
  // A single-part message has no part number; IMAP calls its body "1".
  return part ? { ...part, part: part.part ?? "1" } : null;
}

/** Runs of whitespace as one space, trimmed. */
export const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

export function snippetOf(text: string): string {
  const flat = collapse(text);
  return flat.length <= SNIPPET_CHARS ? flat : `${flat.slice(0, SNIPPET_CHARS - 1)}…`;
}

/** HTML as text, read and kept within the message cap. */
export const mailHtmlText = (html: string): string =>
  htmlToText(html.slice(0, MAX_TEXT_CHARS * 4)).slice(0, MAX_TEXT_CHARS);

const KEPT_PARAMETERS = new Set(["charset", "format", "delsp"]);

/** A raw body part, maybe cut short, decoded by its structure: transfer encoding, charset, HTML. */
export async function decodePartText(raw: Uint8Array, node: MessageStructureObject): Promise<string> {
  const parameters = Object.entries(node.parameters ?? {})
    .filter(([key]) => KEPT_PARAMETERS.has(key.toLowerCase()))
    .map(([key, value]) => `; ${key}="${value.replace(/["\r\n]/g, "")}"`)
    .join("");
  const html = node.type.toLowerCase() === "text/html";
  const encoding = (node.encoding ?? "7bit").replace(/[^a-z0-9-]/gi, "");
  const header = [
    `Content-Type: ${html ? "text/html" : "text/plain"}${parameters}`,
    `Content-Transfer-Encoding: ${encoding}`,
    "",
    "",
  ].join("\r\n");
  const parsed = await simpleParser(Buffer.concat([Buffer.from(header, "latin1"), Buffer.from(raw)]));
  if (!html) return parsed.text ?? "";
  return mailHtmlText(typeof parsed.html === "string" ? parsed.html : (parsed.text ?? ""));
}
