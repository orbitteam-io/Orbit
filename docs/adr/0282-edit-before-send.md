# 0282. Edit before send: the person rewrites an approval's words, and the agent learns how they write

- Status: Accepted (built: engine, route, web card, phone sheet)
- Date: 2026-12-07
- Amends: ADR 0015 (approvals: an approved action may run with the words its decider wrote), ADR 0120 (learning: an edit is a lesson)
- Code: `packages/engine/src/approval-edits.ts` (`EDITABLE_PARAMS`, `editableFields`, `applyEdits`, `editedNote`); `decideApproval`'s `edits` and `ApprovalView.editable`/`edited` in `approvals.ts`; the note on the result in `runApproved` (`tools/gateway.ts`); `learnFromEdits` in `context/feedback.ts`; column `approvals.edits` (migration 0382); route `POST …/approvals/{id}/approve` body `edits`; web `apps/web/src/components/ApprovalEdit.tsx` in `ApprovalAsk.tsx`; phone `apps/mobile/src/features/approvals/ApprovalSheet.tsx`; tests `packages/engine/test/approval-edits.test.ts`

## Context

An agent that writes an email or a post asks before it goes out (ADR 0015). The person could only approve or refuse it. When the words were almost right, the way to fix them was to refuse with a reason and wait for a new draft, or approve something they would have written differently. Each such fix also said something about how the person writes, and nothing kept it.

## Decision

1. **What may be edited.** Only the words an action sends: the parameters named `subject`, `title`, `body`, `text`, `message`, `content`, `caption`, `comment` and `description` that hold text. Never who it goes to, where, or any other value of the call. Not on a request approved ahead for a routine's run (that run finds its approval by the exact call), and not on a tool whose call is a plan of steps (`browser_`, `chrome_`, `desktop_`, `apps_`), where the words sit inside the steps. The server says which fields a person may edit on each request (`editable`, only to whoever may decide it).
2. **Approving with edits.** `edits` comes only with approve. In the same transaction that approves, the row's `params` and `detail` take the person's words, `actionHash` is recomputed over them, and `edits` keeps who edited, when, and each field's words as the agent wrote them. Empty text, a field not listed, or more than 100,000 characters is a 400. A field left as it was is no edit.
3. **The run goes on from what was sent.** The gateway runs the stored `params`, so the person's words go out; the result the run reads adds one line saying which fields a person edited, so the agent does not repeat its own draft later in the conversation.
4. **Learning the person's way of writing.** Each edit becomes a high-trust lesson for that agent (`learnFromEdits`): the draft and what was sent, short excerpts of each. Not in a confidential thread, and not when the text looks like a secret.
5. **On the card.** "Edit" next to Approve opens the fields in the preview's place; "Send with my edits" approves (held for high risk, like Approve), "Cancel" goes back. Once approved, the card says it was edited by whom. The same on the phone's request sheet.

## Consequences

- Almost-right drafts go out in one step instead of a refusal and a new request.
- What the agent learns from edits shows in its memory like any other lesson, where the person can read or remove it.
- An edited request keeps the agent's first words on the row (`edits.fields`), so the audit can tell what was asked from what went out.
