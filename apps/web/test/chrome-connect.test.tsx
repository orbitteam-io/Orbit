import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import type { ChromeLink } from "@cyryx-orbit/client";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/** Linking the person's own browser through Orbit's extension (ADR 0277 §2). */

afterEach(() => cleanup());

function apiWithLinks(links: ChromeLink[]) {
  const api = createFakeApi(seedState());
  const made: string[] = [];
  const removed: string[] = [];
  api.chromeLinks = {
    create: async (orgId) => {
      made.push(orgId);
      return {
        code: "c0de-for-the-extension_123456789",
        link: { id: "l2", name: "", connected: false, createdAt: "", lastSeenAt: null },
      };
    },
    list: async () => links,
    remove: async (_orgId, linkId) => {
      removed.push(linkId);
    },
  };
  return { api, made, removed };
}

describe("the connect page", () => {
  test("one click makes the link and hands the code to the extension in the address", async () => {
    const { api, made } = apiWithLinks([]);
    const replace = spyOn(window.location, "replace").mockImplementation(() => {});
    try {
      await renderApp("/chrome/connect", { api });
      await settle(4);
      await act(async () => fireEvent.click(screen().getByRole("button", { name: "Conectar a Acme" })));
      await settle(4);
      expect(made).toHaveLength(1);
      expect(String(replace.mock.calls[0]?.[0])).toBe("/chrome/connected#code=c0de-for-the-extension_123456789");
    } finally {
      replace.mockRestore();
    }
  });

  test("lists the browsers linked now and removes one", async () => {
    const { api, removed } = apiWithLinks([
      { id: "l1", name: "Brave on macOS", connected: true, createdAt: "", lastSeenAt: null },
    ]);
    await renderApp("/chrome/connect", { api });
    await settle(6);
    expect(screen().getByText(/Brave on macOS/)).toBeTruthy();
    await act(async () => fireEvent.click(screen().getByRole("button", { name: "Remover" })));
    await settle(2);
    expect(removed).toEqual(["l1"]);
    expect(screen().queryByText(/Brave on macOS/)).toBeNull();
  });
});

describe("the optional Chrome Web Store offer", () => {
  afterEach(() => localStorage.clear());

  test("welcome offers the verified listing, fits the existing tour and never makes a link", async () => {
    const { api, made } = apiWithLinks([]);
    await renderApp(`/org/${ORG_ID}?arrival=1`, { api });
    await settle(12);
    await act(async () => fireEvent.click(screen().getByRole("button", { name: "Conhecer o Orbit" })));
    await settle(8);
    const store = screen().getByRole("link", { name: "Adicionar ao Chrome" });
    expect(store.getAttribute("href")).toBe(
      "https://chromewebstore.google.com/detail/orbit-for-your-browser/hhdlkfpjjcaohfbahcghdihbdibghioo",
    );
    expect(store.getAttribute("rel")).toContain("noreferrer");
    expect(store.getAttribute("target")).toBe("_blank");
    expect(screen().getByText(/Abra a extensão/).textContent).toContain("Acme");
    await act(async () => fireEvent.click(screen().getByRole("button", { name: /^Próximo/ })));
    await settle(4);
    expect(screen().queryByText("Adicionar ao Chrome")).toBeNull();
    expect(made).toEqual([]);
  });

  test("a linked browser can be managed without connecting again", async () => {
    const { api, made } = apiWithLinks([
      { id: "browser", name: "Chrome", connected: true, createdAt: "", lastSeenAt: null },
    ]);
    await renderApp(`/org/${ORG_ID}/settings/devices`, { api });
    await settle(12);
    expect(screen().getByRole("link", { name: "Gerenciar navegadores" }).getAttribute("href")).toBe("/chrome/connect");
    expect(screen().queryByText("Adicionar ao Chrome")).toBeNull();
    expect(made).toEqual([]);
  });

  test("on a phone the offer explains where to install it instead of opening a desktop store", async () => {
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: "Android" });
    try {
      const { api, made } = apiWithLinks([]);
      await renderApp(`/org/${ORG_ID}/settings/devices`, { api });
      await settle(10);
      expect(screen().getByText(/No computador, abra o Orbit/)).toBeTruthy();
      expect(screen().queryByRole("link", { name: "Adicionar ao Chrome" })).toBeNull();
      expect(made).toEqual([]);
    } finally {
      Reflect.deleteProperty(navigator, "userAgent");
    }
  });

  test("do not offer a linked browser a second time in the tour", async () => {
    const { api, made } = apiWithLinks([
      { id: "existing", name: "Chrome", connected: true, createdAt: "", lastSeenAt: null },
    ]);
    await renderApp(`/org/${ORG_ID}?arrival=1`, { api });
    await settle(12);
    await act(async () => fireEvent.click(screen().getByRole("button", { name: "Conhecer o Orbit" })));
    await settle(8);
    expect(screen().getByRole("dialog", { name: "Onde seus agentes trabalham" })).toBeTruthy();
    expect(screen().queryByText("Adicionar ao Chrome")).toBeNull();
    expect(screen().queryByText("Gerenciar navegadores")).toBeNull();
    expect(made).toEqual([]);
  });

  test("a failed status read does not prevent installing or using device settings", async () => {
    const { api, made } = apiWithLinks([]);
    if (api.chromeLinks)
      api.chromeLinks.list = async () => {
        throw new Error("offline");
      };
    await renderApp(`/org/${ORG_ID}/settings/devices`, { api });
    await settle(10);
    expect(screen().getByRole("link", { name: "Adicionar ao Chrome" })).toBeTruthy();
    expect(made).toEqual([]);
  });
});
