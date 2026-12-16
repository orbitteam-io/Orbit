import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const press = async (k: string, el = document.activeElement ?? document.body) => {
  await act(async () => {
    fireEvent.keyDown(el, { key: k });
    fireEvent.keyUp(el, { key: k });
  });
  await settle(4);
};
const openMenu = async () => {
  const account = screen().getByRole("button", { name: /^Conta: / });
  account.focus();
  await press("Enter", account);
  return screen().getAllByRole("menu")[0] as HTMLElement;
};
const names = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((el) => el.getAttribute("aria-label") ?? el.textContent);

describe("Adicionar pessoas", () => {
  test("the old account link cannot open a product invite dialog or a menu entry", async () => {
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}?account=invites`, { api: createFakeApi(seedState()) });
    await settle(6);
    expect(names(await openMenu())).not.toContain("Adicionar pessoas");
  });
});
