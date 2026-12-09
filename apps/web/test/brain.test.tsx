import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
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
const open = async (tab?: string) => {
  const state = seedState();
  const api = createFakeApi(state);
  await renderApp(`/org/${ORG_ID}/brain${tab ? `?tab=${tab}` : ""}`, { api });
  await settle(8);
  return { state };
};

describe("Second Brain (ADR 0310)", () => {
  test("lists what was kept, with its topics, and keeps a new note", async () => {
    const { state } = await open();
    expect(screen().getByRole("heading", { name: "Cérebro", level: 1 })).toBeTruthy();
    expect(within(notes()).getByText("Pricing call with Ana")).toBeTruthy();
    const topics = screen().getByRole("complementary", { name: "Assuntos" });
    expect(within(topics).getByRole("button", { name: "Launch 2" })).toBeTruthy();
    const box = screen().getByRole("textbox", { name: "Nova nota" });
    await type(box, "Call the bank about the card #finance");
    await click(screen().getByRole("button", { name: "Guardar" }));
    expect(state.calls.some((c) => c.method === "brain.capture")).toBe(true);
    expect(within(notes()).getAllByText("Call the bank about the card #finance").length).toBeGreaterThan(0);
  });

  test("a topic filters the notes and can be cleared", async () => {
    await open();
    const topics = screen().getByRole("complementary", { name: "Assuntos" });
    await click(within(topics).getByRole("button", { name: /Ana/ }));
    expect(screen().getByText("Sobre Ana")).toBeTruthy();
    expect(within(notes()).queryByText("How to write a launch post")).toBeNull();
    await click(screen().getByRole("button", { name: "Mostrar todas as notas" }));
    expect(within(notes()).getByText("How to write a launch post")).toBeTruthy();
  });

  test("asks the brain and opens a cited note", async () => {
    await open("ask");
    await type(screen().getByRole("textbox", { name: /Pergunte ao seu Cérebro/ }), "What did Ana want for pricing?");
    await click(screen().getByRole("button", { name: "Perguntar" }));
    const cite = screen().getByRole("button", { name: "Nota 1" });
    await click(cite);
    expect(screen().getByRole("dialog")).toBeTruthy();
  });

  test("the map shows each topic as a star that opens its notes", async () => {
    await open("map");
    const star = screen().getByRole("button", { name: /^Launch, Projeto/ });
    await click(star);
    expect(screen().getByText("Sobre Launch")).toBeTruthy();
  });

  test("import offers the four sources", async () => {
    await open("import");
    for (const name of ["Notion", "Obsidian", "Google Docs", "Arquivos"])
      expect(screen().getByRole("radio", { name: new RegExp(name) })).toBeTruthy();
    expect(screen().getByText("Nada importado ainda.")).toBeTruthy();
  });
});
