import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { setNewShellLook } from "../src/lib/shell-look";
import { createFakeApi, ENG_ID, KEPLER_ID, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  setNewShellLook(false);
  localStorage.clear();
});

const nav = () => document.getElementById("app-nav") as HTMLElement;
const go = async (path = `/org/${ORG_ID}/c/${ENG_ID}`) => {
  const state = withRightHand(seedState());
  const app = await renderApp(path, { api: createFakeApi(state) });
  await settle(8);
  return { state, ...app };
};

describe("the new look (ADR 0311)", () => {
  test("off by default: the current sidebar, top bar and Home, unchanged", async () => {
    await go();
    expect(document.documentElement.dataset.shell).toBeUndefined();
    expect(nav().getAttribute("data-areas")).toBeNull();
    expect(nav().querySelector('[data-section="tools"]')).not.toBeNull();
    expect(nav().querySelector(".kepler-pin")).toBeNull();
    expect(document.querySelector(".shell__tools")).toBeNull();
    // Kepler keeps its row among the direct messages.
    expect(nav().querySelector('.sidebar__item[data-right-hand=""]')).not.toBeNull();
  });

  test("on: the areas' column with names, Kepler pinned once, the tools' block gone", async () => {
    setNewShellLook(true);
    await go();
    expect(document.documentElement.dataset.shell).toBe("v2");
    expect(nav().getAttribute("data-layout")).toBe("column");
    expect(nav().getAttribute("data-areas")).toBe("true");
    expect(nav().querySelector('[data-section="tools"]')).toBeNull();
    const column = within(nav()).getByRole("toolbar");
    const names = [...column.querySelectorAll(".sidebar__tile-label")].map((n) => n.textContent);
    // Home and the inbox head the column; More keeps the rest.
    expect(names.slice(0, 2)).toEqual(["Início", "Caixa de entrada"]);
    expect(names).toContain("Mais");
    const pinned = nav().querySelectorAll('[data-right-hand=""]');
    expect(pinned.length).toBe(1);
    expect(pinned[0]?.classList.contains("kepler-pin")).toBe(true);
    expect(pinned[0]?.getAttribute("href")).toBe(`/org/${ORG_ID}/dm/agent/${KEPLER_ID}`);
  });

  test("on: the top bar has Kepler in its search, the inbox, help and settings", async () => {
    setNewShellLook(true);
    await go();
    const top = document.querySelector(".shell__top") as HTMLElement;
    expect(top.getAttribute("data-look")).toBe("v2");
    expect(top.querySelector(".shell__command-text")?.textContent).toBe(
      "Pergunte ao Kepler, busque ou vá para qualquer lugar…",
    );
    expect(within(top).getByRole("link", { name: "Configurações" }).getAttribute("href")).toBe(
      `/org/${ORG_ID}/settings`,
    );
    expect(
      within(top)
        .getByRole("link", { name: /Caixa de entrada|esperando/ })
        .getAttribute("href"),
    ).toBe(`/org/${ORG_ID}/notifications`);
    const help = within(top).getByRole("button", { name: "Ajuda" });
    help.focus();
    await act(async () => {
      fireEvent.keyDown(help, { key: "Enter" });
      fireEvent.keyUp(help, { key: "Enter" });
    });
    await settle(3);
    expect(screen().getByRole("menuitem", { name: "Páginas de ajuda" })).toBeTruthy();
  });

  test("the switch in the account menu turns it on and off, kept on this device", async () => {
    await go();
    const top = document.querySelector(".shell__top") as HTMLElement;
    const account = within(top).getByRole("button", { name: /^Conta/ });
    account.focus();
    await act(async () => {
      fireEvent.keyDown(account, { key: "Enter" });
      fireEvent.keyUp(account, { key: "Enter" });
    });
    await settle(3);
    await act(async () =>
      fireEvent.click(screen().getByRole("menuitemcheckbox", { name: "Experimentar o novo visual" })),
    );
    await settle(3);
    expect(localStorage.getItem("orbit.shell")).toBe("v2");
    expect(nav().getAttribute("data-areas")).toBe("true");
    setNewShellLook(false);
    await settle(3);
    expect(localStorage.getItem("orbit.shell")).toBeNull();
    expect(nav().getAttribute("data-areas")).toBeNull();
    expect(nav().querySelector('[data-section="tools"]')).not.toBeNull();
  });

  test("on: Home opens with Kepler's brief and the ask, Kepler first", async () => {
    setNewShellLook(true);
    await go(`/org/${ORG_ID}/home`);
    const brief = screen().getByRole("region", { name: "Resumo do Kepler" });
    expect(brief.querySelector(".kepler-brief__name")?.textContent).toContain("Kepler");
    expect(within(brief).getByRole("region", { name: /Peça|Pedir|agente/i })).toBeTruthy();
    expect(within(brief).getByRole("combobox").textContent).toContain("Kepler");
  });
});
