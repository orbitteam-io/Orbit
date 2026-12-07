import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { keys, type SurfaceLink } from "@cyryx-orbit/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(4);
};

const pending = (over: Partial<SurfaceLink> = {}): SurfaceLink => ({
  nudge: { on: false, afterHours: 4, quietFrom: 22, quietTo: 8 },
  id: "ig-link-1",
  status: "pending",
  display: "@ana.souza",
  profileName: "Ana Souza",
  orgId: ORG_ID,
  orgName: "Acme",
  createdAt: new Date().toISOString(),
  confirmedAt: null,
  expiresAt: new Date(Date.now() + 9 * 60_000).toISOString(),
  pinSet: false,
  ...over,
});

/** Configurações › Notificações, with Instagram's direct messages on (`instagram`) or off (undefined). */
async function notifications(instagram: ReturnType<typeof seedState>["instagram"]) {
  const state = seedState();
  state.instagram = instagram;
  const app = await renderApp(`/org/${ORG_ID}/settings/notifications`, { api: createFakeApi(state) });
  await settle(6);
  const row = () =>
    (document.querySelector("#notice-instagram-help, #notice-instagram-status")?.closest(".settings-row") as
      | HTMLElement
      | undefined) ?? null;
  return { state, app, row };
}

const calls = (state: ReturnType<typeof seedState>, method: string) =>
  state.calls.filter((c) => c.method === method).map((c) => c.args);

describe("Instagram's row in Notificações", () => {
  test("hidden where the server has no Instagram account, and never asked there", async () => {
    const off = await notifications(undefined);
    expect(off.row()).toBeNull();
    expect(calls(off.state, "surfaces.list").filter((a) => a[0] === "instagram")).toHaveLength(0);
  });

  test("Vincular opens Instagram's chat with the code as its link, then the person confirms who wrote", async () => {
    const { state, app, row } = await notifications({ links: [] });
    const r = row() as HTMLElement;
    expect(r.querySelector(".settings-row__label")?.textContent).toBe("Instagram");
    await click(within(r).getByRole("button", { name: "Vincular" }));
    expect(calls(state, "surfaces.mintCode")).toEqual([[ORG_ID, "instagram"]]);
    const dialog = screen().getByRole("dialog");
    expect(
      within(dialog).getByRole("img", { name: "QR code que abre sua conversa com o Orbit no Instagram" }),
    ).toBeTruthy();
    expect(dialog.textContent).toContain("Mande qualquer mensagem, como oi");
    const open = within(dialog).getByRole("link", { name: "Abrir o Instagram" });
    expect(open.getAttribute("href")).toBe("https://ig.me/m/orbitteam?ref=KQ7M-3XPI");

    state.instagram?.links.push(pending());
    await act(async () => app.services.queryClient.invalidateQueries({ queryKey: keys.surfaceLinks }));
    await settle(6);
    const confirm = screen().getByRole("dialog");
    expect(confirm.querySelector(".surface-sender")?.textContent).toContain("@ana.souza");
    expect(confirm.textContent).toContain("no Instagram sobre seus workspaces");
    await click(within(confirm).getByRole("button", { name: "Sim, vincular" }));
    expect(calls(state, "surfaces.confirm")).toEqual([["ig-link-1"]]);
    expect(state.instagram?.links[0]?.status).toBe("active");
  });

  test("linked: the sender, the PIN and Desvincular; no unread reminder, which Instagram's 24 hours can't keep", async () => {
    const { row } = await notifications({
      links: [pending({ status: "active", confirmedAt: new Date().toISOString(), expiresAt: null })],
    });
    const r = row() as HTMLElement;
    expect(r.textContent).toContain("@ana.souza");
    expect(within(r).getByRole("button", { name: "Desvincular" })).toBeTruthy();
    expect(document.getElementById("notice-instagram-pin-help")).toBeTruthy();
    expect(document.getElementById("notice-surface-nudge-help")).toBeNull();
  });
});
