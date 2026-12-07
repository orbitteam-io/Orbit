import { type Agent, type Approval, useDecideApproval } from "@cyryx-orbit/client";
import { approvalRisk } from "@cyryx-orbit/client/lib/approval-kind";
import { Field, Textarea } from "@cyryx-orbit/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { prepareBurst } from "@/components/Sky";
import { HoldToApprove } from "@/pages/ApprovalsPage";

/**
 * "Editar antes de enviar" (ADR 0282): the words an approval would send, by field, as the agent wrote them, for the
 * person to rewrite. Only what the server lists as `editable` (an email's subject and text, a post's words); the rest
 * of the action stays as asked.
 */
export type ApprovalDraft = Record<string, string>;

/** The agent's words for each field the person may rewrite, to start editing from. */
export function draftOf(approval: Approval): ApprovalDraft {
  const draft: ApprovalDraft = {};
  for (const key of approval.editable ?? []) {
    const value = approval.params[key];
    if (typeof value === "string") draft[key] = value;
  }
  return draft;
}

/** Only what changed goes to the server: the rest stays the agent's. */
export function changedOf(approval: Approval, draft: ApprovalDraft): ApprovalDraft {
  const changed: ApprovalDraft = {};
  for (const [key, value] of Object.entries(draft)) if (value !== approval.params[key]) changed[key] = value;
  return changed;
}

const ONE_LINE = new Set(["subject", "title"]);

/** The fields, each in its own box: a subject or title on one line, text growing with what it holds. */
export function ApprovalEditor({
  agent,
  draft,
  onChange,
}: {
  agent: Agent | undefined;
  draft: ApprovalDraft;
  onChange: (draft: ApprovalDraft) => void;
}) {
  const { t } = useTranslation();
  const tt = t as unknown as (key: string, options?: Record<string, unknown>) => string;
  return (
    <div className="ap-edit">
      {Object.keys(draft).map((key, i) => {
        const label = tt(`approval.edit.field.${key}`, { defaultValue: key });
        const empty = draft[key]?.trim() === "";
        return (
          <Field key={key} label={label} error={empty ? t("approval.edit.empty") : undefined}>
            <Textarea
              rows={ONE_LINE.has(key) ? 1 : 6}
              autoGrow
              autoFocus={i === 0}
              invalid={empty}
              value={draft[key] ?? ""}
              onChange={(e) => onChange({ ...draft, [key]: e.target.value })}
            />
          </Field>
        );
      })}
      <p className="ap-edit__hint">{t("approval.edit.hint", { name: agent?.name ?? t("channel.unknownAgent") })}</p>
    </div>
  );
}

/** Sends the action with the person's words: one click, or held for high risk, like Approve. */
export function SendEditedButton({
  approval,
  draft,
  onSent,
}: {
  approval: Approval;
  draft: ApprovalDraft;
  onSent: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const decide = useDecideApproval(org.id);
  const blank = Object.values(draft).some((v) => v.trim() === "");
  return (
    <HoldToApprove
      label={t("approval.edit.send")}
      holdLabel={t("approval.edit.hold")}
      high={approvalRisk(approval) === "high"}
      id={approval.id}
      pending={decide.isPending || blank}
      onGo={(el) => {
        const burst = prepareBurst(el);
        const edits = changedOf(approval, draft);
        decide.mutate(
          { id: approval.id, decision: "approve", edits: Object.keys(edits).length ? edits : undefined },
          {
            onSuccess: () => {
              burst();
              onSent();
            },
          },
        );
      }}
    />
  );
}
