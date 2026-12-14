import { expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Governance } from "@/features/master/Governance";

test("admin must review a catalogue change, backed by its current revision; cancel makes no request", async () => {
  const prev = globalThis.fetch;
  const writes: unknown[] = [];
  const item = { name: "Proposal review", ref: "proposal-v1", version: 7, reports: 2, withdrawn: false };
  const state = {
    at: "2026-12-13T21:00:00Z",
    taskLimitCents: 0,
    heldTasks: 1,
    heldUsd: 0.25,
    providers: [],
    events: [],
    monitor: true,
    restricted: true,
    recent: [],
    templates: [item],
  };
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url).endsWith("/monitor"))
      return Response.json({
        providers: ["linear"],
        events: [
          {
            id: "one",
            provider: "linear",
            kind: "issue.update",
            reference: "ref",
            occurredAt: state.at,
            receivedAt: state.at,
          },
        ],
      });
    if (init?.body) {
      writes.push(JSON.parse(String(init.body)));
      item.withdrawn = true;
      item.version += 1;
      return Response.json({ version: item.version, withdrawn: true });
    }
    return Response.json(state);
  }) as typeof fetch;
  try {
    const ui = render(<Governance locale="en" orgId="one" />);
    const press = async (name: string) => {
      const el = await ui.findByRole("button", { name });
      await act(async () => {
        fireEvent.click(el);
      });
    };
    expect(await ui.findByText("Proposal review")).toBeTruthy();
    expect(await ui.findByText("Selected workspaces")).toBeTruthy();
    expect(await ui.findByText("None")).toBeTruthy();
    expect(await ui.findByText("linear · issue.update")).toBeTruthy();
    await press("Withdraw");
    await press("Cancel");
    await press("Export OTLP");
    await press("Cancel");
    expect(writes).toEqual([]);
    await press("Withdraw");
    await press("Confirm");
    expect(await ui.findByRole("button", { name: "Restore" })).toBeTruthy();
    expect(writes).toEqual([{ op: "withdraw", ref: "proposal-v1", version: 7, reviewed: true }]);
  } finally {
    cleanup();
    globalThis.fetch = prev;
  }
});
test("a rejected request displays no controls or previous catalogue", async () => {
  const old = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({}, { status: 403 })) as unknown as typeof fetch;
  try {
    const ui = render(<Governance locale="en" orgId="two" />);
    expect(await ui.findByRole("alert")).toBeTruthy();
    expect(ui.queryByRole("button", { name: "Export OTLP" })).toBeNull();
    expect(ui.queryByRole("button", { name: "Withdraw" })).toBeNull();
  } finally {
    cleanup();
    globalThis.fetch = old;
  }
});
