import { ConflictError, holdsSecret, sha256, ValidationError } from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";

const DAY = 86400000;
function permitted(value: string) {
  return (
    !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value.replace(/[\r\n\t]/g, "")) &&
    !/(?:https?:\/\/|www\.|bearer\s+\S+|(?:password|senha|passwd|secret|api[_ -]?key|token)["']?\s*[:=])/i.test(
      value,
    ) &&
    !holdsSecret(new TextEncoder().encode(value))
  );
}
const line = (max: number, min = 0) =>
  z.string().trim().min(min).max(max).refine(permitted, "Remove links, hidden characters or credentials");
const heading = (max: number, min = 0) => line(max, min).refine((v) => !/[\r\n\t]/.test(v));
const fields = z
  .object({
    objective: heading(180, 1),
    agreement: line(700),
    source: heading(180),
    pending: line(700),
    next: line(700, 1),
    due: z.union([z.iso.date(), z.literal("")]),
    format: z.enum(["text", "slides", "table", "page", "art"]),
    content: line(12000, 1),
    notes: line(1500),
    restricted: z.array(z.number().int().min(1).max(100)).max(100),
    variants: z
      .array(
        z
          .object({
            size: z.enum(["square", "story", "wide"]),
            font: z.string().regex(/^[\p{L}0-9 _-]{1,50}$/u),
            headline: heading(96, 1),
            caption: heading(140),
          })
          .strict(),
      )
      .max(3),
  })
  .strict();
const work = { id: z.uuid(), version: z.number().int().positive() };
const recipient = z.string().min(1).max(200);
const copyFormat = z.literal("pptx").optional();
export const download = z.strictObject({
  op: z.literal("download"),
  id: z.uuid(),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
});
export const command = z.discriminatedUnion("op", [
  z.object({ op: z.literal("create"), id: z.uuid(), fields }).strict(),
  z.object({ op: z.literal("edit"), ...work, fields }).strict(),
  z.object({ op: z.literal("claim"), ...work, previous: recipient }).strict(),
  z.object({ op: z.literal("restore"), ...work, revision: z.number().int().positive() }).strict(),
  z
    .object({
      op: z.literal("prompt"),
      ...work,
      choice: z.enum(["tomorrow", "nextWeek", "dismiss", "mute", "resume", "plan"]),
    })
    .strict(),
  z.object({ op: z.literal("advance"), ...work }).strict(),
  z.object({ op: z.literal("review"), ...work, recipient, format: copyFormat }).strict(),
  z
    .object({
      op: z.literal("deliver"),
      format: copyFormat,
      ...work,
      recipient,
      digest: z.string().regex(/^[0-9a-f]{64}$/),
      token: z.uuid(),
      approved: z.literal(true),
    })
    .strict(),
  z
    .object({
      op: z.literal("propose"),
      before: line(400),
      after: line(400, 1),
      origin: heading(180, 1),
      days: z.number().int().min(1).max(365),
      shared: z.literal(true),
    })
    .strict(),
  z.object({ op: z.literal("rule"), ...work, choice: z.enum(["approve", "reject", "revert"]) }).strict(),
]);
export type Command = z.infer<typeof command>;
export type Fields = z.infer<typeof fields>;
export type Lesson = {
  id: string;
  before: string;
  after: string;
  origin: string;
  by: string;
  created: string;
  expires: string;
  decision: "proposed" | "approved" | "rejected" | "reverted";
  history: { action: string; by: string; at: string }[];
};
export type Work = {
  id: string;
  revisions: { fields: Fields; by: string; at: string; restored?: number }[];
  rules: string[];
  transfers: { from: string; to: string; at: string }[];
  reminder: "active" | "dismiss" | "mute";
  snoozeUntil: number;
  stage: "open" | "research" | "writing" | "check" | "done";
  review?: {
    format?: "pptx";
    by: string;
    recipient: string;
    recipientFingerprint: string;
    digest: string;
    tokenHash: string;
    expires: number;
  };
  receipts: { format?: "pptx"; id: string; revision: number; to: string; digest: string; by: string; at: string }[];
};

export const latest = (w: Work) => {
  const entry = w.revisions.at(-1);
  if (!entry) throw new ConflictError("Missing version");
  return entry.fields;
};

export function activeLesson(rule: Lesson, now: number) {
  return rule.decision === "approved" && Date.parse(rule.expires) > now;
}

export function decide(rule: Lesson, actor: string, choice: "approve" | "reject" | "revert", now: number) {
  if (
    Date.parse(rule.expires) <= now ||
    (choice === "revert" ? rule.decision !== "approved" : rule.decision !== "proposed")
  )
    throw new ConflictError("This correction is no longer available.");
  rule.decision = choice === "approve" ? "approved" : choice === "reject" ? "rejected" : "reverted";
  rule.history.push({ by: actor, action: choice, at: new Date(now).toISOString() });
}

export function suggest(w: Work, now: number) {
  const due = latest(w).due;
  return Boolean(
    due && w.stage === "open" && w.reminder === "active" && w.snoozeUntil <= now && Date.parse(due) <= now + 14 * DAY,
  );
}

export function reminder(w: Work, choice: Extract<Command, { op: "prompt" }>["choice"], now: number) {
  if (choice === "resume") {
    w.reminder = "active";
    w.snoozeUntil = 0;
    return;
  }
  if (!suggest(w, now)) throw new ConflictError("Suggestion expired.");
  if (choice === "plan") w.stage = "research";
  else if (choice === "tomorrow" || choice === "nextWeek") w.snoozeUntil = now + (choice === "tomorrow" ? 1 : 7) * DAY;
  else w.reminder = choice;
}

export function advance(w: Work) {
  switch (w.stage) {
    case "research":
      if (!latest(w).source || !latest(w).agreement) throw new ValidationError("Add a source and decision first.");
      w.stage = "writing";
      break;
    case "writing":
      w.stage = "check";
      break;
    case "check":
      w.stage = "done";
      break;
    default:
      throw new ConflictError("No active step");
  }
}

// All outgoing text, including a newly generated deck, passes this screen. No files, attachments, embedded links,
// presenter notes, artwork metadata or previous revisions. Human review remains necessary.
const sensitive =
  /(?:\p{Sc}|\b(?:USD|EUR|BRL|GBP|confidential|confidencial|restrit[oa]s?|restricted|intern[oa]s?|internal|private|privad[oa]|nda|budget|opex|capex|arr|mrr|salaries|profits|expenses|prices|orcamento|salarios?|projections?|orçamento|financeir[oa]s?|financ(?:e|ial)s?|profit|loss|revenue|receita|margin|margem|ebitda|salary|salário|costs?|custos?|preço|price|forecast|lucro|faturamento|despesa|investment|payroll|metadata|metadados|notes?|notas?|comentários?|comments?|anexos?|attachment|assets?|http|https)\b|(?:data|file):|@|[<>]|\d{8,})/iu;

export function sections(f: Fields) {
  return f.format === "slides" ? f.content.split(/^\s*---\s*$/m).map((s) => s.trim()) : [f.content];
}

export function checkFields(f: Fields) {
  const parts = sections(f);
  if (parts.length > 100 || parts.some((p) => !p) || f.restricted.some((i) => i > parts.length))
    throw new ValidationError("Check slide numbers and remove empty sections.");
  if (f.format === "table") {
    const rows = f.content.split("\n");
    if (rows.length > 200 || rows.some((v) => !/^[^,\r\n]{1,80},\s*(?:0|[1-9]\d{0,8})\s*$/.test(v)))
      throw new ValidationError("Use up to 200 rows, one label and a non-negative integer per line.");
  }
  if (
    (f.format === "art") !== Boolean(f.variants.length) ||
    new Set(f.variants.map((v) => v.size)).size !== f.variants.length
  )
    throw new ValidationError("Choose one distinct size per artboard.");
}

export function sanitize(f: Fields) {
  checkFields(f);
  if (f.format === "art") throw new ValidationError("Only text can be delivered.");
  const omitted: number[] = [];
  const text = sections(f)
    .filter((section, i) => {
      const remove = f.restricted.includes(i + 1) || sensitive.test(section.normalize("NFKC")) || !permitted(section);
      if (remove) omitted.push(i + 1);
      return !remove;
    })
    .join("\n\n---\n\n");
  if (!text) throw new ValidationError("No eligible text. Review financial, private and restricted sections.");
  return { text, omitted, digest: sha256(text) };
}

export function revise(w: Work, body: Extract<Command, { op: "edit" | "restore" }>, actor: string, at: string) {
  if (w.revisions.length >= 40) throw new ConflictError("Version limit reached. Create another item.");
  const previous = latest(w);
  const fields = body.op === "edit" ? body.fields : w.revisions[body.revision - 1]?.fields;
  if (!fields) throw new ValidationError("Unknown revision");
  checkFields(fields);
  if (previous.due !== fields.due && w.reminder === "dismiss") w.reminder = "active";
  w.revisions.push({ fields, by: actor, at, ...(body.op === "restore" ? { restored: body.revision } : {}) });
}
