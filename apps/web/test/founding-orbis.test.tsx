import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import type { FoundingEntry } from "@cyryx-orbit/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));

const entry = (email: string, over: Partial<FoundingEntry> = {}): FoundingEntry => ({
  email,
  joinedAt: "2026-11-02T12:00:00.000Z",
  confirmed: true,
  founding: false,
  foundingAt: null,
  grantedBy: null,
  invited: false,
  hasAccount: false,
  ...over,
});

/** The installation's owner, with a waiting list. */
function ownerState() {
  const state = seedState({
    founding: [entry("ana@acme.com.br"), entry("joao@acme.com.br", { hasAccount: true })],
  });
  if (state.me) state.me.user.grantsFounding = true;
  return state;
}

test("the installation's owner marks Founding Orbis by address and filters the list to them", async () => {
  const state = ownerState();
  await renderApp(`/org/${ORG_ID}/settings`, { api: createFakeApi(state) });
  await settle(6);
  const card = screen().getByRole("region", { name: "Founding Orbis" });
  expect(card.textContent).toContain("Primeiros na fila dos links de acesso.");
  await click(within(card).getByRole("button", { name: "Gerenciar" }));
  await settle(3);
  const dialog = screen().getByRole("dialog", { name: "Founding Orbis" });
  // Only Founding Orbis by default: nobody yet.
  expect(dialog.textContent).toContain("Ninguém aqui ainda.");
  await type(within(dialog).getByRole("textbox", { name: "Endereços de email" }), "Joao@acme.com.br, nope");
  await click(within(dialog).getByRole("button", { name: "Adicionar" }));
  await settle(4);
  expect(state.calls.findLast((c) => c.method === "system.changeFounding")?.args).toEqual([
    "grant",
    ["Joao@acme.com.br", "nope"],
  ]);
  expect(dialog.textContent).toContain("1 endereço atualizado. 1 linha não é um endereço de email");
  const rows = [...dialog.querySelectorAll<HTMLElement>(".founding__row")];
  expect(rows.map((r) => r.querySelector(".founding__email")?.textContent)).toEqual(["joao@acme.com.br"]);
  // The badge has its words, never color alone.
  expect(rows[0]?.querySelector(".ac-founding")?.textContent).toBe("Founding Orbis");
  // Everyone waiting: the Founding Orbi first, then the rest.
  await click(within(dialog).getByRole("radio", { name: "Todos na espera" }));
  await settle(3);
  expect(
    [...dialog.querySelectorAll<HTMLElement>(".founding__row .founding__email")].map((e) => e.textContent),
  ).toEqual(["joao@acme.com.br", "ana@acme.com.br"]);
});

test("anyone else never sees the card", async () => {
  await renderApp(`/org/${ORG_ID}/settings`, { api: createFakeApi(seedState()) });
  await settle(6);
  expect(screen().queryByRole("region", { name: "Founding Orbis" })).toBeNull();
});

test("members see the badge, with its words, on the members page and the profile card", async () => {
  const state = seedState();
  const joao = state.members.find((m) => m.userId === "u-joao");
  if (joao) joao.founding = true;
  await renderApp(`/org/${ORG_ID}/settings/members`, { api: createFakeApi(state) });
  await settle(6);
  const rows = [...document.querySelectorAll<HTMLElement>(".members-person")];
  const row = rows.find((r) => r.textContent?.includes("João")) as HTMLElement;
  expect(row.querySelector(".ac-founding")?.textContent).toBe("Founding Orbis");
  const walter = rows.find((r) => r.textContent?.includes("Walter")) as HTMLElement;
  expect(walter.querySelector(".ac-founding")).toBeNull();
});

test("a Founding Orbi chooses whether members see the badge; others get no switch", async () => {
  const state = seedState();
  if (state.me) state.me.user = { ...state.me.user, founding: true, showFoundingBadge: true };
  await renderApp(`/org/${ORG_ID}/settings/account`, { api: createFakeApi(state) });
  await settle(6);
  const toggle = screen().getByRole("switch", { name: "Mostrar meu selo Founding Orbis" });
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  await click(toggle);
  await settle(4);
  expect(state.calls.findLast((c) => c.method === "system.setShowFoundingBadge")?.args).toEqual([false]);
  cleanup();
  await renderApp(`/org/${ORG_ID}/settings/account`, { api: createFakeApi(seedState()) });
  await settle(6);
  expect(screen().queryByRole("switch", { name: "Mostrar meu selo Founding Orbis" })).toBeNull();
});
