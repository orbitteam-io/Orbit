import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { cleanup, fireEvent } from "@testing-library/react";
import { Team } from "@/features/master/Team";
import { confirmedBytes } from "@/features/master/TeamPresentation";
import { ALYA_ID, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderPage, screen, settle } from "./render";

test("a presentation requires a fresh review for each recipient and format. The self copy appears in its inbox.", async () => {
  const old = globalThis.fetch;
  const work = {
    id: crypto.randomUUID(),
    version: 1,
    owner: "me",
    rules: [],
    stage: "open",
    reminder: "active",
    snoozeUntil: 0,
    revisions: [
      {
        by: "me",
        at: new Date().toISOString(),
        fields: {
          objective: "Spring launch",
          next: "Approve",
          source: "Research",
          pending: "",
          agreement: "",
          format: "slides",
          content: "Launch\n---\nBudget $65,000\n---\nDone",
          notes: "Keep secret",
          variants: [],
          restricted: [2],
        },
      },
    ],
    transfers: [],
    receipts: [],
  };
  const directory = {
    userId: "me",
    agents: [{ id: ALYA_ID, name: "Alya", role: "Analyst", audience: "everyone", owns: true, canManage: true }],
    inbox: [] as { id: string; text: string; fileDigest: string; digest: string; at: string }[],
  };
  const board = {
    rights: { write: true, deliver: true, send: true, manager: true, review: true },
    lessons: [],
    people: [
      { id: "me", name: "Jan", outside: null },
      { id: "other", name: "May", outside: "Agency" },
    ],
    works: [work],
  };
  const actions: Record<string, unknown>[] = [];
  const text = "Launch\n\n---\n\nDone";
  const digest = "4".repeat(64);
  const token = crypto.randomUUID();
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== "POST") return Response.json(String(url).includes("/team/") ? board : directory);
    const action = JSON.parse(String(init.body));
    actions.push(action);
    work.version++;
    if (action.op === "review")
      return Response.json({
        id: work.id,
        version: work.version,
        preview: {
          text,
          digest,
          token,
          expires: Date.now() + 300000,
          omitted: [2],
          format: "pptx",
          recipient: action.recipient,
        },
      });
    directory.inbox.push({
      id: "copy",
      text,
      fileDigest: digest,
      digest: "9".repeat(64),
      at: new Date().toISOString(),
    });
    return Response.json({ id: work.id, version: work.version });
  }) as typeof fetch;
  try {
    await renderPage(<Team orgId={ORG_ID} locale="en" />, { api: createFakeApi(seedState()), org: true });
    await settle();
    const ui = screen();
    const change = (name: string, value: string) =>
      fireEvent.change(ui.getByLabelText(new RegExp("^" + name)), { target: { value } });
    change("Shared work", work.id);
    await settle();
    expect(ui.queryByText("My inbox")).toBeNull();
    change("Delivery format", "pptx");
    change("Recipient", "other");
    fireEvent.click(ui.getByRole("button", { name: "Review PowerPoint" }));
    await settle();
    expect(document.querySelectorAll(".ot-export li")).toHaveLength(2);
    expect(document.querySelector(".ot-export")?.textContent).not.toContain("Budget");
    expect(document.querySelector(".ot-export")?.textContent).not.toContain("Keep secret");
    expect(actions[0]).toMatchObject({ op: "review", format: "pptx", recipient: "other", version: 1 });
    change("Recipient", "me");
    expect(ui.queryByRole("button", { name: /Approve and/ })).toBeNull();
    fireEvent.click(ui.getByRole("button", { name: "Review PowerPoint" }));
    await settle();
    change("Delivery format", "text");
    expect(ui.queryByRole("button", { name: /Approve and/ })).toBeNull();
    change("Delivery format", "pptx");
    change("Recipient", "me");
    fireEvent.click(ui.getByRole("button", { name: "Review PowerPoint" }));
    await settle();
    fireEvent.click(ui.getByRole("button", { name: "Approve and save to my inbox" }));
    await settle();
    expect(actions).toHaveLength(4);
    expect(actions[3]).toEqual({
      op: "deliver",
      format: "pptx",
      recipient: "me",
      id: work.id,
      digest,
      token,
      version: 4,
      approved: true,
    });
    expect(ui.getByRole("button", { name: "Download editable PowerPoint" })).toBeTruthy();
  } finally {
    cleanup();
    globalThis.fetch = old;
  }
}, 30000);

test("the browser refuses swapped bytes and redirects before download", async () => {
  const old = globalThis.fetch;
  const sample = "PPTX file bytes (sample)";
  const digest = createHash("sha256").update(sample).digest("hex");
  const id = crypto.randomUUID();
  const copy = { orgId: ORG_ID, digest, id };
  let payload = sample;
  let request: RequestInit | undefined;
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    request = init;
    return new Response(payload, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "x-orbit-sha256": digest,
      },
    });
  }) as typeof fetch;
  try {
    const signal = new AbortController().signal;
    const file = await confirmedBytes(copy, signal);
    expect(new TextDecoder().decode(file)).toBe(sample);
    expect(request?.redirect).toBe("error");
    expect(request?.cache).toBe("no-store");
    expect(JSON.parse(String(request?.body))).toEqual({ op: "download", id, digest });
    payload = "Unexpected replacement";
    await expect(confirmedBytes(copy, signal)).rejects.toThrow("File mismatch");
    await expect(confirmedBytes({ ...copy, digest: "8".repeat(64) }, signal)).rejects.toThrow("File unavailable");
  } finally {
    globalThis.fetch = old;
  }
});
