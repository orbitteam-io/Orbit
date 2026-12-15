import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { orbitPaletteOf, setNewShellLook, setOrbitPalette } from "../src/lib/shell-look";
import { createFakeApi, ENG_ID, KEPLER_ID, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  setOrbitPalette("sky");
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

  test("default Home puts the request and actionable work before the animated crew", async () => {
    setNewShellLook(false);
    await go(`/org/${ORG_ID}/home`);
    const home = document.querySelector(".home[data-priority]") as HTMLElement;
    const ask = home.querySelector(".home-ask") as HTMLElement;
    const mural = home.querySelector(".home-mural") as HTMLElement;
    const crew = home.querySelector(".crew-orbit[data-compact]") as HTMLElement;
    expect(Boolean(ask.compareDocumentPosition(mural) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(mural.compareDocumentPosition(crew) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });

  test("on: Home opens with Kepler's brief and the ask, Kepler first", async () => {
    setNewShellLook(true);
    await go(`/org/${ORG_ID}/home`);
    const brief = screen().getByRole("region", { name: "Resumo do Kepler" });
    expect(brief.querySelector(".kepler-brief__name")?.textContent).toContain("Kepler");
    expect(within(brief).getByRole("region", { name: /Peça|Pedir|agente/i })).toBeTruthy();
    expect(within(brief).getByRole("combobox").textContent).toContain("Kepler");
    const home = document.querySelector(".home[data-priority]") as HTMLElement;
    const mural = home.querySelector(".home-mural") as HTMLElement;
    const crew = home.querySelector(".crew-orbit[data-compact]") as HTMLElement;
    expect(home.querySelector(".home-gauges")).toBeNull();
    expect(Boolean(brief.compareDocumentPosition(mural) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    expect(Boolean(mural.compareDocumentPosition(crew) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });
});

describe("Orbit preview isolation", () => {
  test("the account selector is opt-in, local and reversible", async () => {
    expect(orbitPaletteOf(null)).toBe("sky");
    expect(orbitPaletteOf("unknown")).toBe("sky");
    await go(`/org/${ORG_ID}/settings/account`);
    const group = () => screen().queryByRole("radiogroup", { name: /^Orbit / });
    const root = document.documentElement.dataset;
    expect(group()).toBeNull();
    setOrbitPalette("green");
    expect(root.orbitPalette).toBeUndefined();
    expect(localStorage.getItem("orbit.shell.palette")).toBeNull();
    await act(async () => setNewShellLook(true));
    await settle(3);
    expect(root.orbitPalette).toBe("sky");
    const options = within(group() as HTMLElement).getAllByRole("radio");
    expect(options).toHaveLength(3);
    expect(options[0]?.getAttribute("aria-checked")).toBe("true");
    await act(async () => fireEvent.click(options[1] as HTMLElement));
    expect(root.orbitPalette).toBe("green");
    expect(localStorage.getItem("orbit.shell.palette")).toBe("green");
    await act(async () => setNewShellLook(false));
    expect(group()).toBeNull();
    expect(root.orbitPalette).toBeUndefined();
    await act(async () => setNewShellLook(true));
    expect(root.orbitPalette).toBe("green");
  });

  test("a personal workspace ignores an enabled team preview", async () => {
    setNewShellLook(true);
    setOrbitPalette("violet");
    const state = seedState();
    const org = state.me?.organizations[0];
    if (!org) throw new Error("Missing organization fixture");
    org.mode = "personal";
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
    await settle(8);
    expect(document.querySelector(".shell")).toBeTruthy();
    expect(document.querySelector(".shell[data-orbit-workspace]")).toBeNull();
    expect(document.querySelector(".shell__top[data-look=v2]")).toBeNull();
    expect(nav().hasAttribute("data-areas")).toBe(false);
  });

  test("both unsent messages and their editors survive palette changes and switching back", async () => {
    const { state, router } = await go(`/org/${ORG_ID}/c/${ENG_ID}?thread=m-1`);
    const channel = () => screen().getByRole("combobox", { name: "Mensagem para #eng" }) as HTMLTextAreaElement;
    const thread = () => screen().getByRole("combobox", { name: "Responder na thread" }) as HTMLTextAreaElement;
    const header = document.querySelector(".channel__header") as HTMLElement;
    const actions = [...header.querySelectorAll(".channel__acts > *")];
    expect(actions.length).toBeGreaterThan(0);
    const main = channel();
    const reply = thread();
    const href = router.state.location.href;
    await act(async () => {
      fireEvent.change(main, { target: { value: "draft in eng" } });
      fireEvent.change(reply, { target: { value: "thread draft" } });
    });
    for (const choice of [true, "green", "violet", "sky", false] as const) {
      await act(async () => (typeof choice === "boolean" ? setNewShellLook(choice) : setOrbitPalette(choice)));
      await settle(2);
      expect(Boolean(document.querySelector(".shell[data-orbit-workspace]"))).toBe(choice !== false);
      expect(header === document.querySelector(".channel__header")).toBe(true);
      expect(header.querySelectorAll(".ac-avatar")).toHaveLength(0);
      const current = [...header.querySelectorAll(".channel__acts > *")];
      expect(current.length).toBe(actions.length);
      expect(current.every((element, i) => element === actions[i])).toBe(true);
      expect(channel() === main).toBe(true);
      expect(thread() === reply).toBe(true);
      expect(main.value).toBe("draft in eng");
      expect(reply.value).toBe("thread draft");
      expect(router.state.location.href).toBe(href);
    }
    expect(state.calls.some((c) => c.method === "chat.post")).toBe(false);
    expect(document.documentElement.dataset.orbitPalette).toBeUndefined();
    expect(nav().querySelector('[data-section="tools"]')).not.toBeNull();
  });
});
