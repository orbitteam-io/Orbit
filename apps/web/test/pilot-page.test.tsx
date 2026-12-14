import { expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { cleanup, fireEvent, waitFor } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

test("the actual workspace router opens all eight pilot pages and disposes local inputs between tabs", async () => {
  const old = globalThis.fetch;
  const state = seedState({
    authConfig: {
      pilotSurfaces: ["lens", "dining", "team", "meetings", "growth", "reports", "commerce", "governance"],
    },
  });
  const api = createFakeApi(state);
  const seen: string[] = [];
  const reply: Record<string, unknown> = {
    lens: { org: "Pilot", account: "demo@example.test", links: [], agents: [] },
    "master/dining/bookings": { receipts: [], pending: null, review: null, writes: true },
    "master/team": { agents: [], inbox: [], userId: "one" },
    "master/meetings": { agents: [], inbox: [], meetings: [] },
    "master/growth": { templates: [] },
    "master/growth/inbox": {
      sources: [],
      config: null,
      version: 0,
      waiting: false,
      matched: 0,
      more: false,
      pending: [],
    },
    "master/commerce": {
      request: null,
      offers: [],
      review: null,
      expiresAt: 0,
      pending: null,
      receipts: [],
      notice: null,
      version: 0,
      simulated: true,
      writes: true,
    },
    "master/governance": {
      at: "2026-12-13T21:00:00Z",
      providers: null,
      restricted: false,
      monitor: false,
      heldUsd: 0,
      heldTasks: 0,
      taskLimitCents: null,
      events: [],
      recent: [],
      templates: [],
    },
    "master/reports": { runs: [], lessons: { approved: 0, proposed: 0, rejected: 0, reverted: 0 }, truncated: false },
  };
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path =
      String(input)
        .split("?")[0]
        ?.split(ORG_ID + "/")[1] ?? "";
    seen.push(path);
    if (!Object.hasOwn(reply, path)) throw new Error("Unexpected pilot path");
    return Response.json(reply[path]);
  }) as typeof fetch;
  try {
    await renderApp("/org/" + ORG_ID + "/pilot", { api });
    await waitFor(() => expect(screen().queryByText("Orbit Labs")).not.toBeNull(), { timeout: 4500 });
    for (const [title, path] of [
      ["Lens", "lens"],
      ["Simulador de reservas", "master/dining/bookings"],
      ["Equipe", "master/team"],
      ["Reuniões", "master/meetings"],
      ["Modelos", "master/growth"],
      ["Viagens e compras", "master/commerce"],
      ["Governança", "master/governance"],
      ["Uso", "master/reports"],
    ] as const) {
      const control = screen().getByRole("navigation", { name: "Recursos do piloto" });
      const target = Array.from(control.querySelectorAll("button")).find((x) => x.textContent === title);
      if (!target) throw new Error("Page not found: " + title);
      fireEvent.click(target);
      await settle(4);
      if (title === "Lens") {
        expect(seen).not.toContain(path);
        fireEvent.click(await screen().findByRole("button", { name: "Escolher um Orbi" }));
      }
      await waitFor(() => expect(seen).toContain(path), { timeout: 4000 });
      expect(target.getAttribute("aria-current")).toBe("page");
      if (title !== "Lens") expect(document.querySelector(".orbit-lens-panel")).toBeNull();
    }
    expect(screen().getByText("Histórico de execuções")).toBeTruthy();
  } finally {
    cleanup();
    globalThis.fetch = old;
  }
}, 30000);
