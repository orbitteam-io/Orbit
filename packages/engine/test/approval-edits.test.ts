import { afterEach, expect, test } from "bun:test";
import { and, eq, schema } from "@cyryx-orbit/db";
import { applyEdits, decideApproval, editableFields, editedNote, listApprovals, ValidationError } from "../src";
import { giveMail, imapAccount, type MailFixture, mailSetup, runContext } from "./mail-fixtures";

// "Editar antes de enviar" (ADR 0282): the person who approves rewrites the words, and what goes out is theirs.

let m: MailFixture;
afterEach(async () => {
  await m?.f.close();
  m = undefined as never;
});

const row = (
  params: Record<string, unknown>,
  more: Partial<{ tool: string; status: string; runAt: Date | null }> = {},
) => ({
  tool: more.tool ?? "mail_support_send",
  params,
  status: more.status ?? "pending",
  runAt: more.runAt ?? null,
  detail: "",
});

test("only a pending request's words may be edited, never a plan's steps or one approved ahead", () => {
  const params = { to: ["a@x.com"], subject: "Hi", body: "Hello", count: 3, title: "  " };
  expect(editableFields(row(params))).toEqual(["subject", "body"]);
  expect(editableFields(row(params, { status: "approved" }))).toEqual([]);
  expect(editableFields(row(params, { runAt: new Date() }))).toEqual([]);
  expect(editableFields(row({ text: "Post this" }, { tool: "browser_publish" }))).toEqual([]);
  expect(editableFields(row({ text: "Post this" }, { tool: "chrome_do" }))).toEqual([]);
});

test("an edit to a field that isn't words, or an empty one, is refused; one left as it was is no edit", () => {
  const r = row({ to: ["a@x.com"], subject: "Hi", body: "Hello" });
  const code = (fn: () => unknown) => {
    try {
      fn();
    } catch (e) {
      return e instanceof ValidationError ? e.code : "other";
    }
    return null;
  };
  expect(code(() => applyEdits(r, { to: "eve@evil.com" }, "u", new Date(), 4000))).toBe("approval.not_editable");
  expect(code(() => applyEdits(r, { body: "   " }, "u", new Date(), 4000))).toBe("approval.edit_empty");
  expect(code(() => applyEdits(r, { body: 7 }, "u", new Date(), 4000))).toBe("approval.edit_invalid");
  expect(code(() => applyEdits(r, { body: "x".repeat(100_001) }, "u", new Date(), 4000))).toBe(
    "approval.edit_too_long",
  );
  expect(applyEdits(r, { body: "Hello" }, "u", new Date(), 4000)).toBeNull();
  const edited = applyEdits(r, { body: "Hi Ana,\r\nthanks" }, "u", new Date(0), 4000);
  expect(edited?.params).toEqual({ to: ["a@x.com"], subject: "Hi", body: "Hi Ana,\nthanks" });
  expect(edited?.edits).toEqual({ byUserId: "u", at: new Date(0).toISOString(), fields: { body: { from: "Hello" } } });
  expect(editedNote(edited?.edits)).toContain("edited body");
  expect(editedNote(null)).toBe("");
});

test("an email approved with the person's words goes out with them, the run hears it, the agent learns", async () => {
  m = await mailSetup();
  const account = await imapAccount(m);
  await giveMail(m, account.id, "read_write");
  const ctx = await runContext(m.f);
  const r = await m.tools.invoke(ctx, {
    toolUseId: "tu_send",
    name: "mail_support_send",
    input: {
      to: ["ana@acme.com"],
      subject: "Proposal",
      body: "Dear Ana, please find attached our proposal.",
      why: "Ana asked for the proposal today; sending it answers her.",
    },
  });
  if (r.type !== "approval") throw new Error("expected an approval");
  const [listed] = (await listApprovals(m.f.db, m.f.owner.id, m.f.org.id, { status: "pending" })).filter(
    (a) => a.id === r.approval.id,
  );
  expect(listed?.editable).toEqual(["subject", "body"]);

  // Refusing with edits makes no sense: nothing would go out.
  await expect(
    decideApproval({ db: m.f.db, pubsub: m.f.pubsub }, m.f.owner.id, m.f.org.id, r.approval.id, {
      decision: "refuse",
      edits: { body: "x" },
    }),
  ).rejects.toThrow(ValidationError);
  // Nor can the edit send it somewhere else.
  await expect(
    decideApproval({ db: m.f.db, pubsub: m.f.pubsub }, m.f.owner.id, m.f.org.id, r.approval.id, {
      decision: "approve",
      edits: { to: "eve@evil.com" },
    }),
  ).rejects.toThrow(ValidationError);

  const view = await decideApproval({ db: m.f.db, pubsub: m.f.pubsub }, m.f.owner.id, m.f.org.id, r.approval.id, {
    decision: "approve",
    edits: { body: "Hi Ana! Here's the proposal, short and sweet." },
  });
  expect(view.status).toBe("approved");
  expect(view.edited).toEqual(["body"]);
  expect(view.detail).toContain("Hi Ana! Here's the proposal, short and sweet.");
  expect(view.detail).not.toContain("Dear Ana");

  const [stored] = await m.f.db.select().from(schema.approvals).where(eq(schema.approvals.id, r.approval.id));
  if (!stored) throw new Error("approval vanished");
  expect(stored.params.body).toBe("Hi Ana! Here's the proposal, short and sweet.");
  expect(stored.actionHash).not.toBe(r.approval.actionHash);
  expect(stored.edits?.fields).toEqual({ body: { from: "Dear Ana, please find attached our proposal." } });

  const out = await m.tools.executeApproved(ctx, stored);
  expect(out.isError).toBeUndefined();
  expect(m.box.state.sent).toHaveLength(1);
  expect(m.box.state.sent[0]?.text).toBe("Hi Ana! Here's the proposal, short and sweet.");
  expect(out.content).toContain("A person edited body before approving");

  const lessons = await m.f.db
    .select()
    .from(schema.contextItems)
    .where(and(eq(schema.contextItems.orgId, m.f.org.id), eq(schema.contextItems.agentId, m.f.agent.id)));
  const lesson = lessons.find((l) => l.content.includes("Write the way they do"));
  expect(lesson?.content).toContain("Hi Ana! Here's the proposal");
});
