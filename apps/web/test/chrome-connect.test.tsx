import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import type { ChromeLink } from "@cyryx-orbit/client";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { createFakeApi, seedState } from "./fake-api";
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
