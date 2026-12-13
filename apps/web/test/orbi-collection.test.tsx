import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { setNewShellLook } from "../src/lib/shell-look";
import { ALYA_ID, createFakeApi, ORG_ID, seedDm, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  setNewShellLook(false);
  localStorage.clear();
});
const click = (el: Element) => act(async () => fireEvent.click(el));
async function edit(on = true, retired = false) {
  setNewShellLook(on);
  const state = seedState();
  if (retired) {
    const agent = state.agents.find((a) => a.id === ALYA_ID);
    if (!agent) throw new Error("missing agent");
    const saved = { orbi: "orb-38", color: "#135abc", eyes: "dots" };
    agent.appearance = saved;
  }
  seedDm(state, { type: "agent", id: ALYA_ID });
  await renderApp(`/org/${ORG_ID}/agents/${ALYA_ID}?tab=settings`, { api: createFakeApi(state) });
  await settle(8);
  return state;
}
test("team pilot: filter without saving, then save an existing ID through the real edit flow", async () => {
  const state = await edit();
  const page = screen();
  const updates = () => state.calls.filter((c) => c.method === "agents.update");
  expect(page.queryByRole("radio", { name: "Stellar" })).toBeNull();
  for (const [name, count] of [
    ["Cosmic", 25],
    ["Celestial", 6],
  ] as const) {
    await click(page.getByRole("radio", { name }));
    expect(document.querySelectorAll("button[data-orbi]").length).toBe(count);
    expect(document.querySelector("[data-orbi=kepler]")).toBeNull();
  }
  expect(updates()).toHaveLength(0);
  expect(document.querySelector(".orbis-selection")).toBeTruthy();
  await click(within(page.getByRole("group", { name: "Celestial" })).getByRole("button", { name: "Vega" }));
  expect(document.querySelector("[data-orbi=vega]")?.getAttribute("aria-pressed")).toBe("true");
  expect(updates()).toHaveLength(0);
  await click(
    within(page.getByRole("region", { name: "Alterações não salvas" })).getByRole("button", { name: /^Salvar/ }),
  );
  await settle(8);
  expect(updates()).toHaveLength(1);
  expect(updates()[0]?.args[2]).toMatchObject({ appearance: { orbi: "vega" } });
});
test("classic editor stays available with the pilot off", async () => {
  await edit(false);
  expect(document.querySelector(".orbis-collection")).toBeNull();
  expect(document.querySelector(".agp-look .ac-carousel")).toBeTruthy();
});

test("a retired variant is rendered as Cosmic without a save or a lost custom color", async () => {
  const state = await edit(true, true);
  expect(document.querySelector("[data-orbi=orb-13]")?.getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelector("[data-orbi=orb-38]")).toBeNull();
  expect(screen().getByRole("radio", { name: "Cosmic" }).getAttribute("aria-checked")).toBe("true");
  expect(state.calls.some((c) => c.method === "agents.update")).toBe(false);
  expect(state.agents.find((a) => a.id === ALYA_ID)?.appearance).toMatchObject({ orbi: "orb-38", color: "#135abc" });
});
