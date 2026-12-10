import { and, type Database, eq, schema, sql } from "@cyryx-orbit/db";
import { serverText } from "@cyryx-orbit/i18n";
import type { AppLocale } from "@cyryx-orbit/i18n/locale";
import { getApproval } from "../approvals";

/**
 * The few approvals a person decides from an outside chat with a number (ADR 0226 addendum of 2026-12-10). Each is
 * one exact tool of one kind of connection, written out whole as fields the person reads before answering. Anything
 * this can't write so that what they read is all that happens goes to the app instead (null).
 */

const { approvals, mailAccounts } = schema;

/** Above this a chat app folds the message or cuts it under its options. */
export const SURFACE_APPROVAL_MAX_CHARS = 900;
export const SURFACE_APPROVAL_MAX_LINES = 20;

type Field = { label: string; value: string; kind: "line" | "address" | "branch" | "text" };
type Act = { heading: string; fields: Field[] };

/** Controls, invisible and direction marks, joiners, variation selectors, soft hyphen, blank-looking letters. */
const HIDDEN_RANGES: readonly (readonly [number, number])[] = [
  [0x0, 0x8],
  [0xb, 0x1f],
  [0x7f, 0x9f],
  [0xad, 0xad],
  [0x34f, 0x34f],
  [0x115f, 0x1160],
  [0x180e, 0x180e],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xe0000, 0xe007f],
];
/** Spaces that aren't the plain one: they can line text up to look like another field. */
const ODD_SPACE_RANGES: readonly (readonly [number, number])[] = [
  [0x9, 0x9],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
];
/** Letters written right to left reorder what follows them on screen. */
const RIGHT_TO_LEFT_RANGES: readonly (readonly [number, number])[] = [
  [0x590, 0x8ff],
  [0xfb1d, 0xfdff],
  [0xfe70, 0xfefc],
  [0x10800, 0x10fff],
  [0x1e800, 0x1efff],
];
/** Whether any character of `value` falls in one of `ranges` (code points, both ends included). */
const hasAny = (value: string, ranges: readonly (readonly [number, number])[]) => {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (ranges.some(([from, to]) => code >= from && code <= to)) return true;
  }
  return false;
};
const ASCII = /^[\x21-\x7e]+$/;

/** True when the value reads as exactly what it is, as the field's kind requires. */
export function shownAsIs(value: string, kind: Field["kind"]): boolean {
  if (hasAny(value, HIDDEN_RANGES) || hasAny(value, ODD_SPACE_RANGES)) return false;
  // A combining mark that no letter takes as its accent stacks over the text around it.
  if (/\p{M}/u.test(value.normalize("NFC")) || value.includes("\r")) return false;
  if (kind === "address" || kind === "branch") return ASCII.test(value);
  if (kind === "text") return !/\n{3,}/.test(value) && !/ {17,}/.test(value);
  return !value.includes("\n") && !/ {3,}/.test(value) && !hasAny(value, RIGHT_TO_LEFT_RANGES);
}

const str = (v: unknown) => (typeof v === "string" ? v : null);
const strings = (v: unknown) =>
  Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : typeof v === "string" ? [v] : null;

/** Exactly these keys and no others: an argument this doesn't know could change what happens. */
const onlyKeys = (params: Record<string, unknown>, known: string[]) =>
  Object.keys(params).every((k) => known.includes(k));

async function actOf(db: Database, row: typeof approvals.$inferSelect, locale: AppLocale): Promise<Act | null> {
  const t = (key: string) => serverText(locale, `chat.body.surfaceApproval.${key}`);
  const p = row.params;
  // A new email from one of the workspace's mailboxes. A reply or forward quotes a message the person can't read here.
  if (/^mail_[a-z0-9_]+_send$/.test(row.tool) && row.connectionId) {
    if (!onlyKeys(p, ["to", "cc", "bcc", "subject", "body", "from"])) return null;
    const [account] = await db
      .select()
      .from(mailAccounts)
      .where(and(eq(mailAccounts.orgId, row.orgId), eq(mailAccounts.id, row.connectionId)));
    const to = strings(p.to ?? []);
    const cc = strings(p.cc ?? []);
    const bcc = strings(p.bcc ?? []);
    const from = str(p.from);
    const body = str(p.body);
    // Without a From of its own, the mailbox's default goes out, unless the agent's own pinned one does: only an
    // explicit one is known here for certain.
    if (!account || !to?.length || !cc || !bcc || body === null || !from) return null;
    const lower = (list: string[]) => list.map((a) => a.trim().toLowerCase());
    return {
      heading: t("email"),
      fields: [
        { label: t("from"), value: from.trim().toLowerCase(), kind: "address" },
        ...lower(to).map((value) => ({ label: t("to"), value, kind: "address" as const })),
        ...lower(cc).map((value) => ({ label: t("cc"), value, kind: "address" as const })),
        ...lower(bcc).map((value) => ({ label: t("bcc"), value, kind: "address" as const })),
        { label: t("subject"), value: str(p.subject) ?? "", kind: "line" },
        { label: t("text"), value: body, kind: "text" },
      ],
    };
  }
  if (row.tool === "github_merge_pull_request" && row.scope === "github:pr.merge") {
    if (!onlyKeys(p, ["owner", "repo", "pullNumber", "merge_method", "commit_title", "commit_message"])) return null;
    const owner = str(p.owner);
    const repo = str(p.repo);
    const number = typeof p.pullNumber === "number" && Number.isInteger(p.pullNumber) ? p.pullNumber : null;
    if (!owner || !repo || number === null) return null;
    const method = str(p.merge_method) ?? "merge";
    if (!["merge", "squash", "rebase"].includes(method)) return null;
    return {
      heading: t("merge"),
      fields: [
        { label: t("repository"), value: `${owner}/${repo}`, kind: "branch" },
        { label: t("pullRequest"), value: `#${number}`, kind: "branch" },
        { label: t("method"), value: method, kind: "branch" },
        { label: t("commitTitle"), value: str(p.commit_title) ?? "", kind: "line" },
        { label: t("commitMessage"), value: str(p.commit_message) ?? "", kind: "text" },
      ],
    };
  }
  if (row.tool === "delete_branches" && row.scope === "github:git.write") {
    if (!onlyKeys(p, ["repo", "branches"])) return null;
    const repo = str(p.repo);
    const branches = strings(p.branches);
    if (!repo || !branches?.length) return null;
    return {
      heading: t("branches"),
      fields: [
        { label: t("repository"), value: repo, kind: "branch" },
        ...branches.map((value) => ({ label: t("branch"), value, kind: "branch" as const })),
      ],
    };
  }
  return null;
}

/**
 * The text an approval goes out with on an outside chat, or null for the app: one of the acts above, written in full,
 * pending, the person's to decide now, and the only request its run waits on (a number would answer one of several).
 */
export async function surfaceApprovalText(
  db: Database,
  orgId: string,
  approvalId: string,
  userId: string,
  locale: AppLocale,
): Promise<string | null> {
  const [row] = await db
    .select()
    .from(approvals)
    .where(and(eq(approvals.orgId, orgId), eq(approvals.id, approvalId), eq(approvals.status, "pending")));
  if (!row?.runId || row.routineId || row.runAt || row.expiresAt.getTime() <= Date.now()) return null;
  const [{ waiting } = { waiting: 0 }] = await db
    .select({ waiting: sql<number>`count(*)::int` })
    .from(approvals)
    .where(and(eq(approvals.orgId, orgId), eq(approvals.runId, row.runId), eq(approvals.status, "pending")));
  if (waiting !== 1) return null;
  const decides = await getApproval(db, userId, orgId, approvalId).then(
    (a) => a.canDecide,
    () => false,
  );
  if (!decides) return null;
  const act = await actOf(db, row, locale);
  if (!act) return null;
  const empty = serverText(locale, "chat.body.surfaceApproval.empty");
  const fields = act.fields.map((f) => ({ ...f, value: f.value.trim() === "" ? empty : f.value }));
  const last = fields.length - 1;
  // Only the last field may take several lines, under its own label, so nothing in it passes for another field.
  if (fields.some((f, i) => (f.kind === "text" && i !== last) || !shownAsIs(f.value, f.kind))) return null;
  const lines = fields.map((f) => (f.kind === "text" ? `${f.label}:\n${f.value}` : `${f.label}: ${f.value}`));
  const text = [act.heading, "", ...lines].join("\n");
  if (text.length > SURFACE_APPROVAL_MAX_CHARS || text.split("\n").length > SURFACE_APPROVAL_MAX_LINES) return null;
  return text;
}
