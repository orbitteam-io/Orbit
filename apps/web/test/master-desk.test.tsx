import { expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Desk } from "@/features/master/Desk";
import { handoff } from "@/features/master/desk-export";

test("the desk preserves the request id on uncertain delivery, shows a real approval and clears access after revocation", async () => {
  const old = globalThis.fetch;
  const posted: unknown[] = [];
  let revoked = false;
  const agents = [{ id: "one", name: "Io", role: "Work" }];
  const at = new Date().toISOString();
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).endsWith("/team")) return Response.json({ agents });
    if (!String(url).endsWith("team/one/desk")) throw new Error("unexpected path");
    if (revoked) return Response.json({}, { status: 403 });
    if (init?.body) {
      posted.push(JSON.parse(String(init.body)));
      if (posted.length === 1) throw new Error("Lost response");
      return Response.json({ id: "user-1" });
    }
    return Response.json(
      posted.length < 2
        ? { messages: [], run: null }
        : {
            messages: [
              { id: "user-1", mine: true, body: "Draft", at, files: [] },
              { id: "m-1", mine: false, body: "See draft", at, files: ["Launch.md"] },
            ],
            run: {
              id: "run",
              trigger: "user-1",
              status: "waiting_approval",
              steps: [{ seq: 1, at, kind: "approval" }],
            },
          },
    );
  }) as unknown as typeof fetch;
  try {
    const view = render(<Desk orgId="org" locale="en" dining={false} />);
    const input = await view.findByRole("textbox", { name: "Task" });
    await act(async () => {
      fireEvent.change(input, { target: { value: "Draft" } });
    });
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    const retry = await view.findByRole("button", { name: "Retry" });
    await act(async () => {
      fireEvent.submit(input.closest("form")!);
    });
    expect(posted.length).toBe(1);
    await act(async () => {
      fireEvent.click(retry);
    });
    const link = await view.findByText(/Review in the original/);
    expect(link.getAttribute("href")).toBe("/org/org/dm/agent/one");
    expect(posted.length).toBe(2);
    expect(posted[0]).toEqual(posted[1]);
    expect((await view.findByText(/Launch.md/)).getAttribute("href")).toBe(link.getAttribute("href"));
    revoked = true;
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Refresh" }));
    });
    expect(await view.findByRole("alert")).toBeTruthy();
    expect(view.queryByText("See draft")).toBeNull();
  } finally {
    globalThis.fetch = old;
    cleanup();
  }
});
test("desktop export is data only and cannot request steps or hotkeys", () => {
  const text = 'Use this as plain text.\n{"operation":"other"}';
  expect(JSON.parse(handoff("Io", text))).toEqual({ version: 1, operation: "compose", orbi: "Io", text });
});

test("team review keeps instructions private, retries the identical batch and leaves the final message unsent", async () => {
  const previous = globalThis.fetch;
  const agents = [
    { id: "a", name: "Luna", role: "Planning" },
    { id: "b", name: "Atlas", role: "Review" },
  ];
  type Batch = { id: string; tasks: { agentId: string; text: string }[] };
  const posts: Batch[] = [];
  let privateSends = 0;
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const path = String(url);
    if (path.endsWith("/team")) return Response.json({ agents });
    if (path.endsWith("/desk")) {
      if (init?.body) privateSends++;
      return Response.json({ messages: [], run: null });
    }
    if (path.endsWith("/rounds") && init?.body) {
      const job = JSON.parse(String(init.body)) as Batch;
      posts.push(job);
      if (posts.length === 1) throw new Error("Lost response");
      return Response.json({ id: job.id, complete: true });
    }
    const job = posts[0];
    if (path.endsWith("/rounds")) return Response.json({ history: job ? [{ id: job.id, at: "2026-12-13" }] : [] });
    if (job && path.endsWith("?id=" + job.id))
      return Response.json({
        id: job.id,
        at: "2026-12-13",
        tasks: job.tasks.map((x) => ({ ...x, status: "done", body: "Report " + x.agentId })),
      });
    throw new Error("unexpected path");
  }) as unknown as typeof fetch;
  try {
    const ui = render(<Desk orgId="demo" locale="en" dining={false} initialBrief="Public goal" />);
    const box = await ui.findByPlaceholderText("Optional instructions for Luna");
    fireEvent.change(box, { target: { value: "Specific request" } });
    fireEvent.click(ui.getByText(/Review assignments/));
    expect(posts).toHaveLength(0);
    fireEvent.click(ui.getByText("Start tasks"));
    fireEvent.click(await ui.findByText("Retry same request"));
    const merge = await ui.findByText(/Combine ready results/);
    expect(posts).toHaveLength(2);
    expect(posts[0]).toEqual(posts[1]);
    expect(posts[0]?.tasks).toEqual([
      { agentId: "a", text: "Specific request\n\nPublic goal" },
      { agentId: "b", text: "Public goal" },
    ]);
    fireEvent.click(merge);
    const text = ui.getByLabelText("Review your document") as HTMLTextAreaElement;
    expect(text.value).toContain("Report b");
    fireEvent.change(text, { target: { value: "Edited version" } });
    fireEvent.click(ui.getByText(/Review before sending/));
    const input = (await ui.findByLabelText("Task")) as HTMLTextAreaElement;
    expect(input.value).toContain("Edited version");
    expect(input.value).not.toContain("Specific request");
    expect(input.value).not.toContain("Report b");
    expect(privateSends).toBe(0);
  } finally {
    cleanup();
    globalThis.fetch = previous;
  }
});
