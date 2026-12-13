import { afterEach, expect, mock, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(cleanup);
const token = "s".repeat(43);
const link = `/orbi-copy#${token}`;
const copy = {
  name: "Orbi de teste",
  role: "Editor",
  instructions: "<b>Leia com cuidado</b>",
  ref: "55f67843-eae6-427d-a790-c3a97fde7110",
  expiresAt: "2027-01-01T00:00:00Z",
};
const click = async (e: HTMLElement) => {
  await act(async () => fireEvent.click(e));
  await settle(3);
};
const open = async (guest = false, path = link) => {
  const state = seedState();
  if (guest) state.me = null;
  const api = createFakeApi(state);
  const preview = mock(async (_token: string) => copy);
  api.orbiCopies.preview = preview;
  const apply = mock(api.imports.apply);
  api.imports.apply = apply;
  await renderApp(path, { api });
  await settle(6);
  return { state, preview, apply };
};
const check = async () => {
  await click(screen().getByRole("checkbox"));
  await act(async () => fireEvent.change(screen().getByRole("combobox"), { target: { value: ORG_ID } }));
  await click(screen().getByRole("button", { name: "Verificar importação" }));
};

test("anonymous recipients can inspect only text and never trigger an import", async () => {
  const { preview, apply } = await open(true);
  expect(preview).toHaveBeenCalledWith(token);
  expect((screen().getByRole("textbox") as HTMLTextAreaElement).value).toBe(copy.instructions);
  expect(screen().getByRole("link", { name: "Entrar em outra aba" }).getAttribute("href")).toBe("/login");
  expect(!!screen().queryByRole("combobox", { name: "Workspace de destino" })).toBe(false);
  expect(screen().getByRole("button", { name: "Baixar cópia JSON" }).hasAttribute("disabled")).toBe(true);
  expect(apply).not.toHaveBeenCalled();
});
test("the chosen workspace receives only one agent after dry run and explicit confirmation", async () => {
  const { state, apply } = await open();
  const count = state.agents.length;
  expect(apply).not.toHaveBeenCalled();
  await check();
  expect(apply).toHaveBeenCalledTimes(1);
  const first = apply.mock.calls[0];
  if (!first) throw new Error("Missing import preview");
  const [org, input] = first;
  expect(org).toBe(ORG_ID);
  expect(input.dryRun).toBe(true);
  expect(input.bundle.agents).toEqual([
    {
      name: copy.name,
      handle: "orbi-55f67843",
      key: "orbi",
      role: copy.role,
      instructions: copy.instructions,
      model: null,
      appearance: {},
      skills: [],
    },
  ]);
  expect(JSON.stringify(input.bundle)).not.toContain(token);
  expect(state.agents.length).toBe(count);
  await click(screen().getByRole("button", { name: "Criar um Orbi" }));
  expect(apply).toHaveBeenCalledTimes(2);
  expect(apply.mock.calls[1]?.[1].dryRun).toBe(false);
  expect(state.agents.length).toBe(count + 1);
  expect(screen().getByRole("link", { name: "Ver meu Orbi" }).getAttribute("href")).toContain(ORG_ID);
});
test("a revoked link is rechecked before creating the copy", async () => {
  const { preview, apply } = await open();
  await check();
  preview.mockRejectedValueOnce(new Error("revoked"));
  await click(screen().getByRole("button", { name: "Criar um Orbi" }));
  expect(screen().getByRole("alert").textContent).toContain("Link indisponível");
  expect(apply).toHaveBeenCalledTimes(1);
});
test("an existing import is never presented as a new agent", async () => {
  const { apply } = await open();
  apply.mockResolvedValueOnce({ items: [{ action: "update", kind: "agent", key: "orbi", label: "Existing" }] });
  await check();
  expect(screen().getByRole("alert").textContent).toContain("Já existe");
  expect(screen().queryByRole("button", { name: "Criar um Orbi" })).toBeNull();
  expect(apply).toHaveBeenCalledTimes(1);
});
test("invalid fragments never go to the server", async () => {
  const { preview, apply } = await open(false, "/orbi-copy#bad");
  expect(screen().getByRole("alert").textContent).toContain("Link indisponível");
  expect(preview).not.toHaveBeenCalled();
  expect(apply).not.toHaveBeenCalled();
});
