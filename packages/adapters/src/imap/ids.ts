/** Message ids and search for the IMAP mail adapter (ADR 0038). */

import type { SearchObject } from "imapflow";
import { MailError, type MailQuery } from "../mail";

/** The most text kept of one message: a model never needs more. */
export const MAX_TEXT_CHARS = 200_000;
export const SNIPPET_CHARS = 200;
export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 50;

/** Where a message is: its folder, the folder's UIDVALIDITY and its UID. */
export interface ImapMessageRef {
  folder: string;
  uidValidity: number;
  uid: number;
}

/** `<folder>:<uidValidity>:<uid>`, the folder percent-encoded. */
export function encodeMessageId(ref: ImapMessageRef): string {
  return [encodeURIComponent(ref.folder), ref.uidValidity, ref.uid].join(":");
}

const MESSAGE_ID = /^([^:]+):(\d{1,20}):(\d{1,10})$/;

const invalidId = () => new MailError("Invalid message id", false);

export function parseMessageId(id: string): ImapMessageRef {
  const parts = MESSAGE_ID.exec(id);
  if (!parts) throw invalidId();
  const [, encodedFolder = "", validity, number] = parts;
  let folder: string;
  try {
    folder = decodeURIComponent(encodedFolder);
  } catch {
    throw invalidId();
  }
  const uidValidity = Number(validity);
  const uid = Number(number);
  const valid = folder !== "" && Number.isSafeInteger(uidValidity) && Number.isSafeInteger(uid) && uid >= 1;
  if (!valid) throw invalidId();
  return { folder, uidValidity, uid };
}

/** The folder was recreated (its UIDVALIDITY changed), so old UIDs point nowhere. */
export function messageGone(): MailError {
  return new MailError("Message no longer available", false);
}

/** A search's size: the default when not a number, else whole and between 1 and the maximum. */
export function searchLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_SEARCH_LIMIT;
  return Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.floor(limit)));
}

function dateOf(value: string, field: "since" | "before"): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new MailError(`Invalid ${field} date`, false);
  return date;
}

/** A query as IMAP SEARCH criteria (FROM, TO, SUBJECT, TEXT, SINCE, BEFORE, UNSEEN); ALL when it asks nothing. */
export function queryToSearch(query: MailQuery): SearchObject {
  const search: SearchObject = {};
  const words: ReadonlyArray<readonly ["from" | "to" | "subject" | "text", string | undefined]> = [
    ["from", query.from],
    ["to", query.to],
    ["subject", query.subject],
    ["text", query.text],
  ];
  for (const [key, value] of words) {
    const trimmed = value?.trim();
    if (trimmed) search[key] = trimmed;
  }
  if (query.since) search.since = dateOf(query.since, "since");
  if (query.before) search.before = dateOf(query.before, "before");
  if (query.unreadOnly) search.seen = false;
  if (Object.keys(search).length === 0) search.all = true;
  return search;
}

/** Distinct UIDs, newest first, at most `limit`. */
export function pickNewest(uids: number[], limit: number): number[] {
  return Array.from(new Set(uids))
    .sort((a, b) => b - a)
    .slice(0, limit);
}
