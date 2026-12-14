import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ALYA_ID, createFakeApi, KEPLER_ID, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, screen, settle } from "./render";

const desk = () => window as Window & { __orbitDesktop?: unknown; __TAURI_INTERNALS__?: unknown };
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  delete desk().__orbitDesktop;
  delete desk().__TAURI_INTERNALS__;
});
const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(9);
};
const button = (name: string) => screen().getByRole("button", { name });
const dialog = () => within(screen().getByRole("dialog"));
const base = `/org/${ORG_ID}`;
const write = async (value: string) => {
  await act(async () => fireEvent.change(dialog().getByRole("textbox"), { target: { value } }));
  await settle(3);
};
const setup = async (state = withRightHand(seedState()), fail = false) => {
  const api = createFakeApi(state);
  const post = api.chat.post;
  const messages: Parameters<typeof post>[2][] = [];
  api.chat.post = async (...args) => {
    messages.push(args[2]);
    if (fail && messages.length === 1) throw new Error("offline");
    return post(...args);
  };
  const { router } = await renderApp(`${base}/home`, { api });
  await settle(10);
  return { router, messages };
};
test("workspace task defaults to Kepler, can choose a specialist and opens the private DM after a single send", async () => {
  const { router, messages } = await setup();
  await click(button("Iniciar tarefa"));
  const selector = dialog().getByRole("combobox") as HTMLSelectElement;
  expect(selector.value).toBe(KEPLER_ID);
  await act(async () => fireEvent.change(selector, { target: { value: ALYA_ID } }));
  await write("   Resuma as decisões da reunião.   ");
  const send = button("Enviar tarefa");
  await act(async () => {
    fireEvent.click(send);
    fireEvent.click(send);
  });
  await settle(12);
  expect(messages).toHaveLength(1);
  expect(messages[0]?.body).toBe("Resuma as decisões da reunião.");
  expect(router.state.location.pathname).toBe(`${base}/dm/agent/${ALYA_ID}`);
});
test("an unconfirmed task keeps the text and idempotency key through retry", async () => {
  const { router, messages } = await setup(withRightHand(seedState()), true);
  await click(button("Iniciar tarefa"));
  await write("Revisar meu relatório");
  await click(button("Enviar tarefa"));
  expect(dialog().getByRole("alert").textContent).toContain("confirmar");
  await click(dialog().getByRole("button", { name: "Tentar novamente" }));
  expect(messages).toHaveLength(2);
  expect(messages[0]?.clientId).toBeTruthy();
  expect(messages[1]?.clientId).toBe(messages[0]?.clientId);
  expect(router.state.location.pathname).toBe(`${base}/dm/agent/${KEPLER_ID}`);
});
test("manual tour opens on the first slide, retains the draft and does not change the arrival preference", async () => {
  localStorage.setItem("orbit.welcome.quick.u-walter", "1");
  const { messages } = await setup();
  await click(button("Iniciar tarefa"));
  await write("Meu rascunho");
  await click(button("Ver tour"));
  expect(document.querySelector(".wiz__art")?.getAttribute("data-step")).toBe("hello");
  await act(async () => fireEvent.keyDown(document, { key: "Escape" }));
  await settle(8);
  expect(localStorage.getItem("orbit.welcome.quick.u-walter")).toBe("1");
  await click(button("Iniciar tarefa"));
  expect((dialog().getByRole("textbox") as HTMLTextAreaElement).value).toBe("Meu rascunho");
  expect(messages).toHaveLength(0);
});
test("no AI means explicit authorization before sending, Lens respects the workspace opt-out", async () => {
  const s = withRightHand(seedState({ authConfig: { pilotSurfaces: ["lens"] } }));
  if (s.me?.organizations[0]) s.me.organizations[0].pilotAllowed = false;
  s.aiStatus = { any: false, agents: s.agents.map((a) => ({ agentId: a.id, state: "no_ai", reason: "no_key" })) };
  const { messages } = await setup(s);
  expect(screen().queryByRole("button", { name: "Orbit Lens" })).toBeNull();
  await click(button("Iniciar tarefa"));
  await write("Revisar entregas");
  expect((button("Enviar tarefa") as HTMLButtonElement).disabled).toBe(true);
  expect(dialog().getByRole("button", { name: "Conectar IA" })).toBeTruthy();
  expect(messages).toHaveLength(0);
});
test("Lens opens directly inside Labs even when Desk is first, and does not upload a selection", async () => {
  const { router, messages } = await setup(
    withRightHand(seedState({ authConfig: { pilotSurfaces: ["desk", "lens"] } })),
  );
  await click(button("Orbit Lens"));
  expect(router.state.location.pathname).toBe(`${base}/pilot`);
  expect(router.state.location.search).toMatchObject({ tool: "lens" });
  expect(await screen().findByRole("button", { name: "Escolher um Orbi" })).toBeTruthy();
  await click(button("Trabalhar com Orbi"));
  expect(screen().queryByRole("button", { name: "Escolher um Orbi" })).toBeNull();
  await click(document.querySelector(".ow-lens") as HTMLButtonElement);
  expect(await screen().findByRole("button", { name: "Escolher um Orbi" })).toBeTruthy();
  expect(messages).toHaveLength(0);
});
test("a native cancellation stays inside the workspace and never sends anything", async () => {
  const { router, messages } = await setup(withRightHand(seedState({ authConfig: { pilotSurfaces: ["lens"] } })));
  const requests: unknown[] = [];
  desk().__orbitDesktop = {};
  desk().__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, args: unknown) => {
      requests.push([cmd, args]);
      return { status: "cancelled" };
    },
  };
  await click(button("Orbit Lens"));
  expect(requests).toContainEqual(["this_mac", { request: { kind: "openLens", orgId: ORG_ID, pt: true } }]);
  expect(router.state.location.pathname).toBe(`${base}/home`);
  expect(messages).toHaveLength(0);
});
