import { expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { cleanup, fireEvent } from "@testing-library/react";
import { Team } from "@/features/master/Team";
import { ALYA_ID, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderPage, screen, settle } from "./render";

test("an authorized teammate can compare chart counts and a stale write preserves the local revision", async () => {
  const old = globalThis.fetch;
  const posts: unknown[] = [];
  const directory = {
    userId: "me",
    agents: [{ id: ALYA_ID, name: "Alya", role: "Analyst", audience: "everyone", owns: true, canManage: true }],
    inbox: [],
  };
  const board = {
    rights: { write: true, review: true, deliver: true, send: false },
    lessons: [],
    people: [{ id: "me", name: "Jan" }],
    works: [],
  };
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push(JSON.parse(String(init.body)));
      return Response.json({ error: { message: "Stale revision" } }, { status: 409 });
    }
    return Response.json(String(url).includes("/team/") ? board : directory);
  }) as typeof fetch;
  try {
    await renderPage(<Team orgId={ORG_ID} locale="en" />, { api: createFakeApi(seedState()), org: true });
    await settle();
    fireEvent.click(screen().getByRole("button", { name: "New work" }));
    fireEvent.change(screen().getByLabelText("Objective"), { target: { value: "Campaign" } });
    fireEvent.change(screen().getByLabelText("Next step"), { target: { value: "Check" } });
    fireEvent.change(screen().getByLabelText(/^Format/), { target: { value: "table" } });
    const field = screen().getByLabelText("Content");
    const text = Array.from({ length: 80 }, (_, i) => `Response ${i + 1},1`).join("\n");
    fireEvent.change(field, { target: { value: text } });
    expect(document.querySelector("caption")?.textContent).toContain("80");
    expect(document.querySelectorAll(".ot-bar")).toHaveLength(80);
    fireEvent.click(screen().getByRole("button", { name: "Save to team" }));
    await settle();
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({ op: "create", fields: { content: text, format: "table" } });
    expect(screen().getByRole("alert").textContent).toContain("Version conflict");
    expect((screen().getByLabelText("Content") as HTMLTextAreaElement).value).toBe(text);
  } finally {
    cleanup();
    globalThis.fetch = old;
  }
}, 30000);
