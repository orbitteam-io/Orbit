import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent } from "@testing-library/react";
import { matchesOrbit } from "../src/components/OrbitFind";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

test("find a teammate across fields, independent of accents and word order", () => {
  expect(matchesOrbit(["José", undefined, "Operações"], "  operacoes   JOSE ")).toBe(true);
  expect(matchesOrbit(["José", null, "Operações"], "operacoes legal")).toBe(false);
  expect(matchesOrbit([], "  ")).toBe(true);
});

async function settings(member = false) {
  const state = seedState();
  if (member && state.me?.organizations[0]) state.me.organizations[0].role = "member";
  const { router } = await renderApp(`/org/${ORG_ID}/settings`, { api: createFakeApi(state) });
  await settle(6);
  const box = screen().getByRole("searchbox", { name: "Buscar configuração" }) as HTMLInputElement;
  const find = async (value: string) => {
    await act(async () => fireEvent.change(box, { target: { value } }));
    await settle(3);
  };
  return { box, router, find };
}

test("settings finder clears with Escape and opens the matching provider section", async () => {
  const { box, router, find } = await settings();
  await find("zzzzzzzz");
  expect(screen().getByText("Nenhuma configuração encontrada.")).toBeTruthy();
  await act(async () => fireEvent.keyDown(box, { key: "Escape" }));
  expect(box.value).toBe("");
  await find("provedores");
  const dest = document.querySelector(".orb-settings-results a");
  expect(dest?.textContent).toContain("Provedores");
  if (dest) await act(async () => fireEvent.click(dest));
  await settle(6);
  expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/settings/usage`);
  expect(document.querySelector(".orb-settings-results")).toBeNull();
});

test("a member cannot discover hidden administrator links through settings search", async () => {
  const { find } = await settings(true);
  await find("cargos");
  expect(document.querySelector('.orb-settings-results a[href$="/roles"]')).toBeNull();
});
