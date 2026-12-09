import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, KEPLER_ID, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(4);
};
const type = async (el: Element, value: string) => {
  await act(async () => fireEvent.change(el, { target: { value } }));
  await settle(1);
};
const notes = () => document.querySelector(".brain__list") as HTMLElement;
const open = async (view?: "ask" | "notes") => {
  const state = seedState();
  const api = createFakeApi(state);
  const r = await renderApp(`/org/${ORG_ID}/wiki${view ? `?view=${view}` : ""}`, { api });
  await settle(8);
  return { state, api, router: r.router };
};
const created = (state: ReturnType<typeof seedState>) =>
  state.calls.filter((c) => c.method === "wiki.create").map((c) => c.args[1] as { title: string; folder?: string });

describe("The Handbook as the second brain (ADR 0310, addendum of 2026-12-09)", () => {
  test("the home keeps a note only for me, and shows the brief with the pages that changed", async () => {
    const { state } = await open();
    const brief = screen().getByRole("region", { name: "Resumo" });
    expect(within(brief).getByRole("link", { name: /Visão geral/ })).toBeTruthy();
    await type(screen().getByRole("textbox", { name: "Nova nota" }), "Call the bank about the card #finance");
    await click(screen().getByRole("button", { name: "Guardar" }));
    expect(state.calls.some((c) => c.method === "brain.capture")).toBe(true);
    expect(created(state)).toEqual([]);
  });

  test("a note for the team becomes a page in the Inbox, which the agents read", async () => {
    const { state } = await open();
    await type(screen().getByRole("textbox", { name: "Nova nota" }), "Refunds within 30 days #support");
    await click(screen().getByRole("radio", { name: "Equipe" }));
    expect(screen().getByText(/os agentes leem/)).toBeTruthy();
    await click(screen().getByRole("button", { name: "Guardar" }));
    expect(created(state)).toEqual([
      expect.objectContaining({ title: "Refunds within 30 days #support", folder: "Inbox" }),
    ]);
  });

  test("My notes lists what I kept, filters by topic and makes a note a Handbook page", async () => {
    const { state, router } = await open("notes");
    expect(screen().getByRole("heading", { name: "Minhas notas", level: 1 })).toBeTruthy();
    const topics = screen().getByRole("complementary", { name: "Assuntos" });
    await click(within(topics).getByRole("button", { name: /Ana/ }));
    expect(screen().getByText("Sobre Ana")).toBeTruthy();
    expect(within(notes()).queryByText("How to write a launch post")).toBeNull();
    await click(screen().getByRole("button", { name: "Mostrar todas as notas" }));
    await click(within(notes()).getByText("How to write a launch post"));
    const dialog = screen().getByRole("dialog");
    await click(within(dialog).getByRole("button", { name: "Transformar em página do Manual" }));
    expect(created(state)).toEqual([expect.objectContaining({ title: "How to write a launch post", folder: "Inbox" })]);
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/wiki/how-to-write-a-launch-post`);
  });

  test("Ask answers from the Handbook's pages first, then my notes, and a cite opens its page", async () => {
    const { router } = await open("ask");
    const form = document.querySelector(".brain__ask") as HTMLElement;
    await type(within(form).getByRole("textbox", { name: "Sua pergunta" }), "How does the deploy and pricing work?");
    await click(within(form).getByRole("button", { name: "Perguntar" }));
    expect(screen().getByText("Destas páginas")).toBeTruthy();
    expect(screen().getByText("Das suas notas")).toBeTruthy();
    await click(screen().getByRole("button", { name: "Fonte 1" }));
    await settle(4);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/wiki/deploy`);
  });

  test("the Handbook's rows open Ask and My notes", async () => {
    await open();
    await click(screen().getByRole("button", { name: "Perguntar" }));
    expect(screen().getByRole("heading", { name: "Pergunte ao Manual", level: 1 })).toBeTruthy();
    await click(screen().getByRole("button", { name: "Minhas notas" }));
    expect(screen().getByRole("heading", { name: "Minhas notas", level: 1 })).toBeTruthy();
  });

  test("the Handbook's import offers Notion and Google Docs", async () => {
    await open();
    const [importButton] = screen().getAllByRole("button", { name: /^Importar$/ });
    if (!importButton) throw new Error("no import button");
    await click(importButton);
    const dialog = screen().getByRole("dialog", { name: "Importar para a base de conhecimento" });
    expect(within(dialog).getByRole("button", { name: "Notion" })).toBeTruthy();
    await click(within(dialog).getByRole("button", { name: "Google Docs" }));
    expect(within(dialog).getByText(/Google Takeout/)).toBeTruthy();
  });

  test("Build with Kepler asks one question at a time, then opens Kepler's conversation", async () => {
    const state = seedState();
    withRightHand(state);
    const api = createFakeApi(state);
    const r = await renderApp(`/org/${ORG_ID}/wiki`, { api });
    await settle(8);
    await click(screen().getByRole("button", { name: "Montar com o Kepler" }));
    const dialog = screen().getByRole("dialog", { name: "Montar o Manual com o Kepler" });
    expect(within(dialog).getByText("Passo 1 de 6")).toBeTruthy();
    await type(within(dialog).getByRole("textbox", { name: "O que a sua empresa faz?" }), "Móveis feitos à mão");
    await click(within(dialog).getByRole("button", { name: "Próximo" }));
    // An unanswered question is skipped.
    for (let i = 0; i < 4; i++) await click(within(dialog).getByRole("button", { name: "Pular" }));
    const site = within(dialog).getByRole("textbox", { name: "Seu site" });
    await type(site, "not a site");
    expect(within(dialog).getByText("Isso não parece um endereço de site.")).toBeTruthy();
    await type(site, "acme.example");
    await click(within(dialog).getByRole("button", { name: "Começar com o Kepler" }));
    const call = state.calls.find((c) => c.method === "brain.startHandbook");
    expect(call?.args[1]).toEqual({ answers: { what: "Móveis feitos à mão" }, website: "acme.example" });
    expect(r.router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${KEPLER_ID}`);
  });
});
