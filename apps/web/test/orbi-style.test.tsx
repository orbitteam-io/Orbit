import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const click = async (element: Element) => {
  await act(async () => fireEvent.click(element));
  await settle(3);
};

test("agent appearance is personal to this device, defaults to Dots and persists Space per user", async () => {
  const state = seedState();
  await renderApp(`/org/${ORG_ID}/settings/account`, { api: createFakeApi(state) });
  await settle(8);

  const choice = screen().getByRole("radiogroup", { name: "Aparência dos agentes" });
  expect(within(choice).getByRole("radio", { name: "Estilo Dots" }).getAttribute("aria-checked")).toBe("true");
  expect(choice.querySelector('img[src="/orbis/space/nova-s.webp"]')).toBeTruthy();
  expect(choice.querySelector('img[src="/orbis/dots/nova-s.webp"]')).toBeTruthy();

  await click(within(choice).getByRole("radio", { name: "Espacial" }));
  expect(localStorage.getItem(`orbit.orbi.style.${state.me?.user.id}`)).toBe("space");

  cleanup();
  await renderApp(`/org/${ORG_ID}/settings/account`, { api: createFakeApi(state) });
  await settle(8);
  expect(screen().getByRole("radio", { name: "Espacial" }).getAttribute("aria-checked")).toBe("true");
});

test("another signed-in person keeps the professional default", async () => {
  localStorage.setItem("orbit.orbi.style.u-walter", "space");
  const state = seedState();
  if (state.me) state.me.user = { ...state.me.user, id: "u-ana", name: "Ana", email: "ana@example.com" };
  await renderApp(`/org/${ORG_ID}/settings/account`, { api: createFakeApi(state) });
  await settle(8);
  expect(screen().getByRole("radio", { name: "Estilo Dots" }).getAttribute("aria-checked")).toBe("true");
});

test("a preference changed in another tab updates the visible choice", async () => {
  const state = seedState();
  await renderApp(`/org/${ORG_ID}/settings/account`, { api: createFakeApi(state) });
  await settle(8);

  const key = `orbit.orbi.style.${state.me?.user.id}`;
  localStorage.setItem(key, "space");
  await act(async () => window.dispatchEvent(new StorageEvent("storage", { key, newValue: "space" })));
  await settle(3);

  expect(screen().getByRole("radio", { name: "Espacial" }).getAttribute("aria-checked")).toBe("true");
});
