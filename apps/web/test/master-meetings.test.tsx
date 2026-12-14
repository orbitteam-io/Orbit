import { expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { cleanup, fireEvent } from "@testing-library/react";
import { Meetings } from "@/features/master/Meetings";
import { ALYA_ID, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderPage, screen, settle } from "./render";

test("a separate, reviewed team brief never copies the private meeting or transcript fingerprint", async () => {
  const old = globalThis.fetch;
  const posts: unknown[] = [];
  const privateNote = {
    summary: "Internal forecast",
    actions: "Call manager",
    decisions: "Stay private",
    sourceHash: "a".repeat(64),
  };
  const entry = {
    key: `meeting.${"d".repeat(64)}`,
    agentId: ALYA_ID,
    provider: "teams",
    title: "Private launch",
    mode: "import",
    version: 2,
    state: "review",
    startsAt: "2026-01-01T12:00:00.000Z",
    reviewedAt: "2026-01-01T13:00:00.000Z",
    note: privateNote,
  };
  const overview = { teamEnabled: true, meetings: [entry], inbox: [], agents: [{ id: ALYA_ID, name: "Alya" }] };
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      return Response.json({ version: 1 });
    }
    return Response.json(String(url).includes("/team/") ? { rights: { write: true } } : overview);
  }) as typeof fetch;
  try {
    await renderPage(<Meetings orgId={ORG_ID} locale="en" />, { api: createFakeApi(seedState()), org: true });
    await settle(3);
    fireEvent.click(screen().getByRole("button", { name: /Private launch/ }));
    expect((screen().getByLabelText("Summary") as HTMLTextAreaElement).value).toBe(privateNote.summary);
    fireEvent.click(screen().getByRole("button", { name: /Prepare a separate/ }));
    expect((screen().getByLabelText("Approved excerpt") as HTMLTextAreaElement).value).toBe("");
    for (const [label, value] of [
      ["Title", "Campaign"],
      ["Approved excerpt", "Launch approved"],
      ["Next step", "Prepare slides"],
    ] as const)
      fireEvent.change(screen().getByLabelText(label), { target: { value } });
    fireEvent.click(screen().getByRole("button", { name: "Review brief" }));
    await settle(3);
    expect(posts).toHaveLength(0);
    fireEvent.click(screen().getByRole("button", { name: "Create team work" }));
    await settle(3);
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      op: "create",
      fields: { objective: "Campaign", next: "Prepare slides", content: "Launch approved" },
    });
    for (const hidden of [...Object.values(privateNote), entry.title, entry.key])
      expect(JSON.stringify(posts[0])).not.toContain(hidden);
  } finally {
    cleanup();
    globalThis.fetch = old;
  }
}, 30000);

test("channel approval requires review, exact proof and explicit consent without moving private content", async () => {
  const old = globalThis.fetch;
  const posts: Record<string, unknown>[] = [];
  const scope = "consent." + "a".repeat(64);
  const id = "receipt." + "b".repeat(64);
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  const threadRef = "R1";
  const review = { scope, version: 1, status: "new", expiresAt };
  const overview = {
    meetings: [],
    agents: [{ id: ALYA_ID, name: "Alya" }],
    teamEnabled: true,
    reviewLinks: [{ agentId: ALYA_ID, scope, version: 1, provider: "slack", expiresAt, groups: 2 }],
    inbox: [{ provider: "slack", agentId: ALYA_ID, id, direct: true, threadRef, at: now, attachments: true, review }],
  };
  const external = "<img src=sample> Never copy this to my draft";
  const draft = "Here is the response.";
  const events: Record<string, object> = {
    open: { state: "new", version: 1, text: external, expiresAt },
    prepare: { state: "prepared", version: 2, draft, proof: "proof", digest: "digest", reviewUntil: expiresAt },
    approve: { state: "approved", version: 3 },
  };
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(overview);
    const body = JSON.parse(String(init.body));
    posts.push(body);
    return Response.json({ ...events[body.op], threadRef, sent: false });
  }) as typeof fetch;
  try {
    await renderPage(<Meetings orgId={ORG_ID} locale="en" />, { api: createFakeApi(seedState()), org: true });
    await settle(4);
    expect(screen().queryByText(external)).toBeNull();
    fireEvent.click(screen().getByRole("button", { name: "Review privately" }));
    await settle(3);
    expect(screen().getByText(external)).toBeTruthy();
    expect(document.querySelector("img[src=sample]")).toBeNull();
    const field = screen().getByLabelText("Write a private reply") as HTMLTextAreaElement;
    expect(field.value).toBe("");
    fireEvent.change(field, { target: { value: draft } });
    fireEvent.click(screen().getByRole("button", { name: "Save and review draft" }));
    await settle(3);
    const approve = screen().getByRole("button", { name: "Approve draft" }) as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    fireEvent.click(screen().getByRole("checkbox", { name: /I checked this exact text/ }));
    expect(approve.disabled).toBe(false);
    fireEvent.click(approve);
    await settle(3);
    expect(screen().getByText("Approved locally. Nothing sent.")).toBeTruthy();
    expect(posts).toEqual([
      { op: "open", scope, id, version: 1 },
      { op: "prepare", scope, id, version: 1, draft },
      { op: "approve", scope, id, version: 2, proof: "proof", digest: "digest", authorized: true },
    ]);
    fireEvent.click(screen().getByRole("button", { name: "Close private view" }));
    await settle(3);
    expect(screen().queryByText(external)).toBeNull();
    expect(screen().queryByText(draft)).toBeNull();
  } finally {
    cleanup();
    globalThis.fetch = old;
  }
}, 30000);
