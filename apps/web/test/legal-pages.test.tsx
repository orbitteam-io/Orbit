import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { accountDeletion, accountDeletionDocument, legalDocument } from "@cyryx-orbit/i18n/legal";
import { cleanup } from "@testing-library/react";
import { LegalPage } from "@/pages/LegalPage";
import { createFakeApi, seedState } from "./fake-api";
import { renderApp, renderPage, screen } from "./render";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const signedOut = () => createFakeApi(seedState({ me: null }));
const OWN = { termsUrl: "https://example.com/terms", privacyUrl: "https://example.com/privacy" };
/** A server that isn't Orbit's, with these legal links of its own. */
const ownServer = (authConfig: Partial<typeof OWN> = {}) =>
  createFakeApi(seedState({ me: null, instance: { cloud: false, url: "https://chat.example.com" }, authConfig }));
/** Orbit Cloud, with the legal links its servers set by default: on another address than this browser's. */
const cloud = () =>
  createFakeApi(
    seedState({
      me: null,
      authConfig: {
        termsUrl: "https://app.orbitteam.io/terms",
        privacyUrl: "https://app.orbitteam.io/privacy",
      },
    }),
  );

test("the tab reads a legal page's title while it shows, and what it read before once it's left", async () => {
  document.title = "Orbit";
  await renderPage(<LegalPage kind="terms" />, { api: signedOut() });
  expect(document.title).toBe(`${legalDocument("terms", "en").title} · Orbit`);
  cleanup();
  expect(document.title).toBe("Orbit");
});

describe("the Terms and the Privacy Policy", () => {
  test("Orbit Cloud's, where the server says it is the Cloud, whatever the browser's address", async () => {
    expect(window.location.origin).toBe("http://localhost:3000");
    const replace = spyOn(window.location, "replace").mockImplementation(() => {});
    try {
      for (const kind of ["terms", "privacy"] as const) {
        await renderApp(`/${kind}`, { api: cloud() });
        expect(screen().getByRole("heading", { level: 1, name: legalDocument(kind, "en").title })).toBeTruthy();
        cleanup();
      }
      const { router } = await renderApp("/termos", { api: cloud() });
      expect(router.state.location.pathname).toBe("/terms");
      expect(screen().getByRole("heading", { level: 1, name: legalDocument("terms", "en").title })).toBeTruthy();
      expect(replace).not.toHaveBeenCalled();
    } finally {
      replace.mockRestore();
    }
  });

  test("any other server sends each to its own page, and shows none of the Cloud's", async () => {
    const replace = spyOn(window.location, "replace").mockImplementation(() => {});
    try {
      await renderApp("/terms", { api: ownServer(OWN) });
      expect(replace.mock.calls.map(([url]) => String(url))).toEqual([OWN.termsUrl]);
      expect(screen().queryByRole("heading", { level: 1 })).toBeNull();
      cleanup();
      await renderApp("/privacidade", { api: ownServer(OWN) });
      expect(replace.mock.calls.map(([url]) => String(url))).toEqual([OWN.termsUrl, OWN.privacyUrl]);
      expect(screen().queryByRole("heading", { level: 1 })).toBeNull();
    } finally {
      replace.mockRestore();
    }
  });

  test("without a page of its own it says so, and where to ask", async () => {
    const replace = spyOn(window.location, "replace").mockImplementation(() => {});
    try {
      await renderApp("/terms", { api: ownServer({ privacyUrl: OWN.privacyUrl }) });
      expect(screen().getByRole("heading", { level: 1 }).textContent).toBe("Este servidor não tem página de termos");
      expect(screen().getByText("Precisa de ajuda? Fale com quem cuida deste servidor.")).toBeTruthy();
      cleanup();
      await renderApp("/privacy", { api: ownServer({ termsUrl: OWN.termsUrl }) });
      expect(screen().getByRole("heading", { level: 1 }).textContent).toBe(
        "Este servidor não tem página de privacidade",
      );
      cleanup();
      // An address of this same server would only come back here.
      await renderApp("/terms", { api: ownServer({ termsUrl: "http://localhost:3000/terms" }) });
      expect(screen().getByRole("heading", { level: 1 }).textContent).toBe("Este servidor não tem página de termos");
      expect(replace).not.toHaveBeenCalled();
    } finally {
      replace.mockRestore();
    }
  });
});

describe("how to delete an account (the page the app stores ask for)", () => {
  test("on Orbit Cloud: the steps in the app, by email, and what is deleted, with the Privacy Policy below", async () => {
    await renderApp("/delete-account", { api: cloud() });
    const doc = accountDeletionDocument("en");
    expect(screen().getByRole("heading", { level: 1, name: doc.title })).toBeTruthy();
    expect(
      screen()
        .getAllByRole("heading", { level: 2 })
        .map((h) => h.textContent),
    ).toEqual(doc.sections.map((s) => s.heading));
    expect(screen().getByRole("link", { name: "contact@orbitteam.io" }).getAttribute("href")).toBe(
      "mailto:contact@orbitteam.io",
    );
    expect(screen().getByRole("link", { name: legalDocument("privacy", "en").title })).toBeTruthy();
  });

  test("on another server: its own Privacy Policy, which says how", async () => {
    const replace = spyOn(window.location, "replace").mockImplementation(() => {});
    try {
      await renderApp("/delete-account", { api: ownServer(OWN) });
      expect(replace.mock.calls.map(([url]) => String(url))).toEqual([OWN.privacyUrl]);
    } finally {
      replace.mockRestore();
    }
  });

  test("its periods match the Privacy Policy's, in English and Portuguese", () => {
    for (const lang of ["en", "pt-BR"] as const) {
      const text = JSON.stringify(accountDeletion[lang]);
      const privacy = JSON.stringify(legalDocument("privacy", lang));
      for (const days of ["7", "30"]) {
        expect(text).toContain(days);
        expect(privacy).toContain(days);
      }
    }
  });
});
