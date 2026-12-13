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
