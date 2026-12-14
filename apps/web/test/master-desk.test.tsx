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
