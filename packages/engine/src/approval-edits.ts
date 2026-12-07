import { ValidationError } from "./errors";
import { mailDetail, parseMailDetail } from "./mail/preview";

/**
 * "Editar antes de enviar" (ADR 0282): the person who approves may change the words an action sends (an email's
 * subject and text, a post's text) before it goes out, and the action runs with their words. Only the words: never
 * who it goes to, where, or anything else the call does. What the agent wrote first is kept on the row (`edits`), the
 * run hears what changed, and the agent learns how the person writes from it.
 */

/** The parameters a person may rewrite: the words that go out, by the names tools give them. */
export const EDITABLE_PARAMS = [
  "subject",
  "title",
  "body",
  "text",
  "message",
  "content",
  "caption",
  "comment",
  "description",
] as const;

/**
 * Tools whose call is a plan of steps (a browser's or a desktop's fills and clicks): the words are inside the steps,
 * so changing one field would send something else than the card shows. They are approved or refused as asked.
 */
const PLANNED = /^(browser_|chrome_|desktop_|apps_)/;

/** The most a field may hold once edited, past what any tool takes for words. */
export const EDIT_MAX_CHARS = 100_000;

/** What an approval row needs to say what may be edited. */
export interface EditableRow {
  tool: string;
  params: Record<string, unknown>;
  status: string;
  /** Approved ahead for a routine's run: that run matches its own call by the exact words, so none is edited. */
  runAt: Date | string | null;
}

/** The fields of this approval a person may rewrite before approving, in the order the card shows them. */
export function editableFields(row: EditableRow): string[] {
  if (row.status !== "pending" || row.runAt || PLANNED.test(row.tool)) return [];
  return EDITABLE_PARAMS.filter((name) => {
    const value = row.params[name];
    return typeof value === "string" && value.trim().length > 0;
  });
}

export interface ApprovalEdits {
  byUserId: string;
  at: string;
  /** Each edited field's words as the agent wrote them. */
  fields: Record<string, { from: string }>;
}

/**
 * The approval's parameters and detail with the person's words, and what changed. Fields left as they were are not
 * edits; none changed returns null. Throws on a field that may not be edited, or an edit left empty.
 */
export function applyEdits(
  row: EditableRow & { detail: string },
  edits: Record<string, unknown>,
  byUserId: string,
  at: Date,
  detailMax: number,
): { params: Record<string, unknown>; detail: string; edits: ApprovalEdits } | null {
  const allowed = new Set(editableFields(row));
  const fields: ApprovalEdits["fields"] = {};
  const params = { ...row.params };
  for (const [name, raw] of Object.entries(edits)) {
    if (!allowed.has(name)) throw new ValidationError(`"${name}" can't be edited here`, "approval.not_editable");
    if (typeof raw !== "string") throw new ValidationError(`"${name}" must be text`, "approval.edit_invalid");
    const before = row.params[name] as string;
    // Line ends as typed on any device; the rest exactly as the person left it.
    const value = raw.replace(/\r\n?/g, "\n");
    if (!value.trim()) throw new ValidationError(`"${name}" can't be empty`, "approval.edit_empty");
    if (value.length > EDIT_MAX_CHARS) throw new ValidationError(`"${name}" is too long`, "approval.edit_too_long");
    if (value === before) continue;
    fields[name] = { from: before };
    params[name] = value;
  }
  if (Object.keys(fields).length === 0) return null;
  return {
    params,
    detail: editedDetail(row.detail, row.params, params, detailMax),
    edits: { byUserId, at: at.toISOString(), fields },
  };
}

/**
 * The card's detail with the new words: an email's is rewritten in its own format (subject and text); any other has
 * each old value replaced where it shows, or the new words added under it.
 */
function editedDetail(
  detail: string,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  max: number,
): string {
  const mail = parseMailDetail(detail);
  if (mail) {
    const subject = typeof after.subject === "string" ? after.subject : mail.subject;
    const body = typeof after.body === "string" ? after.body : mail.body;
    return mailDetail({ ...mail, subject, body }).slice(0, max);
  }
  let out = detail;
  const added: string[] = [];
  for (const name of EDITABLE_PARAMS) {
    const from = before[name];
    const to = after[name];
    if (typeof from !== "string" || typeof to !== "string" || from === to) continue;
    if (from && out.includes(from)) out = out.split(from).join(to);
    else added.push(`${name}: ${to}`);
  }
  return (added.length > 0 ? `${out}\n\n${added.join("\n")}` : out).slice(0, max);
}

/** What the run reads with the action's result when a person edited it: so it goes on from what was really sent. */
export function editedNote(edits: ApprovalEdits | null | undefined): string {
  const names = Object.keys(edits?.fields ?? {});
  if (names.length === 0) return "";
  return `A person edited ${names.join(" and ")} before approving: what went out is their version, not your draft. Go on from what they sent, and write like that next time.`;
}
