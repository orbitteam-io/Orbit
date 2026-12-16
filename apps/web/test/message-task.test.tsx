import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ALYA_ID, createFakeApi, ENG_ID, ORG_ID, seedDm, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

const sample = () => {
  const state = seedState();
  const msg = state.messages.find((m) => m.id === "m-1");
  if (!msg) throw Error("No example message");
  msg.body = "Review the onboarding flow\nCheck the mobile layout and keyboard navigation before Friday.";
  return { state, msg };
};
const old = globalThis.fetch;
afterEach(() => {
  cleanup();
  globalThis.fetch = old;
});
async function menu(name = "João") {
  const bar = screen().getAllByRole("toolbar", { name: "Ações da mensagem de " + name })[0];
  if (!bar) throw Error("No message toolbar");
  const more = within(bar).getByRole("button", { name: "Mais ações da mensagem" });
  await act(async () => {
    more.focus();
    fireEvent.keyDown(more, { key: "Enter" });
    fireEvent.keyUp(more, { key: "Enter" });
  });
  await settle(4);
}
async function open() {
  await menu();
  fireEvent.click(screen().getByRole("menuitem", { name: /Criar tarefa/ }));
  await settle(4);
}
test("native task from the original channel message uses one request and opens issue details", async () => {
  const { state, msg } = sample();
  const api = createFakeApi(state);
  const calls: unknown[] = [];
  const convert = api.issues.fromMessage.bind(api.issues);
  api.issues.fromMessage = async (org, id, input) => {
    calls.push([org, id, input]);
    return convert(org, id, input);
  };
  const { router } = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await settle(10);
  await open();
  expect(screen().getByText(/Todos no workspace/)).toBeTruthy();
  const field = screen().getByRole("textbox", { name: "Título da tarefa" });
  expect((field as HTMLInputElement).value).toBe("Review the onboarding flow");
  fireEvent.change(field, { target: { value: "Review onboarding" } });
  const submit = screen().getByRole("button", { name: "Criar tarefa" });
  await act(async () => {
    fireEvent.click(submit);
    fireEvent.click(submit);
  });
  await settle(14);
  expect(calls).toEqual([[ORG_ID, msg.id, { title: "Review onboarding" }]]);
  expect(router.state.location.pathname).toMatch(/\/issues\/\d+$/);
  expect(state.calls.some((c) => c.method === "chat.post")).toBe(false);
});
test("private audience warning and failed conversion preserve the draft", async () => {
  const { state } = sample();
  const channel = state.channels.find((c) => c.id === ENG_ID);
  if (!channel) throw Error("Missing channel");
  channel.visibility = "private";
  const api = createFakeApi(state);
  api.issues.fromMessage = async () => {
    throw Error("Forbidden");
  };
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api });
  await settle(10);
  await open();
  expect(screen().getByText(/Membros do canal e administradores/)).toBeTruthy();
  const field = screen().getByRole("textbox", { name: "Título da tarefa" });
  fireEvent.change(field, { target: { value: "Private title" } });
  fireEvent.keyDown(field, { key: "Enter" });
  await settle(5);
  expect(screen().getByRole("alert").textContent).toContain("Confira as tarefas");
  expect((field as HTMLInputElement).value).toBe("Private title");
});
test("a direct message never offers task conversion", async () => {
  const state = seedState();
  seedDm(state, { type: "agent", id: ALYA_ID });
  globalThis.fetch = Object.assign(async () => Response.json({ mode: "off" }), { preconnect: old.preconnect });
  await renderApp(`/org/${ORG_ID}/dm/agent/${ALYA_ID}`, { api: createFakeApi(state) });
  await settle(10);
  await menu("Alya");
  expect(screen().queryByRole("menuitem", { name: /Criar tarefa/ })).toBeNull();
});

test("a reply becomes a native task with a link to that reply, leaving chat unchanged", async () => {
  const { state, msg } = sample();
  const reply = {
    ...msg,
    id: "reply-task",
    threadId: msg.id,
    body: "Prepare the release checklist",
    createdAt: new Date(Date.parse(msg.createdAt) + 1000).toISOString(),
  };
  state.messages.push(reply);
  const api = createFakeApi(state);
  await state.openThread?.(ORG_ID, msg.id, reply.createdAt);
  const { router } = await renderApp(`/org/${ORG_ID}/threads/${msg.id}`, { api });
  await settle(12);
  const row = (await screen().findByText(reply.body, {}, { timeout: 4000 })).closest("article");
  if (!row) throw Error("Reply not rendered");
  const more = within(row).getByRole("button", { name: "Mais ações da mensagem" });
  await act(async () => {
    more.focus();
    fireEvent.keyDown(more, { key: "Enter" });
    fireEvent.keyUp(more, { key: "Enter" });
  });
  await settle(4);
  fireEvent.click(screen().getByRole("menuitem", { name: /Criar tarefa/ }));
  await settle(4);
  await act(async () => fireEvent.click(screen().getByRole("button", { name: "Criar tarefa" })));
  await settle(16);
  expect(router.state.location.pathname).toMatch(/\/issues\/\d+$/);
  expect([...document.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toContain(
    `/org/${ORG_ID}/threads/${msg.id}?m=${reply.id}`,
  );
  expect(state.calls.some((c) => c.method === "chat.post")).toBe(false);
});
