import { afterEach, expect, mock, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import type { CopyInstall, CopyReceipt, CopySnapshot } from "@cyryx-orbit/client";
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
const open = async (guest = false, path = link, snapshot: CopySnapshot = copy) => {
  const state = seedState();
  if (guest) state.me = null;
  const api = createFakeApi(state);
  const preview = mock(async (_token: string) => snapshot);
  api.orbiCopies.preview = preview;
  const apply = mock(
    async (_org: string, input: CopyInstall): Promise<CopyReceipt> =>
      input.decision.type === "preview"
        ? { state: "ready", proof: "one-review" }
        : { state: "created", agentId: "one-agent" },
  );
  api.orbiCopies.install = apply;
  api.imports.apply = async () => {
    throw new Error("The generic importer cannot verify a link");
  };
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
  const { apply } = await open();
  expect(apply).not.toHaveBeenCalled();
  await check();
  expect(apply).toHaveBeenCalledTimes(1);
  expect(apply.mock.calls[0]).toEqual([ORG_ID, { source: { ref: copy.ref, token }, decision: { type: "preview" } }]);
  await click(screen().getByRole("button", { name: "Criar um Orbi" }));
  expect(apply).toHaveBeenCalledTimes(2);
  expect(apply.mock.calls[1]).toEqual([
    ORG_ID,
    { source: { ref: copy.ref, token }, decision: { type: "install", reviewed: true, proof: "one-review" } },
  ]);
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
  apply.mockResolvedValueOnce({ state: "existing" });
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

test("the complete public workflow stays visible before installation, without a migration bypass", async () => {
  const { apply } = await open(false, link, {
    ...copy,
    process: { version: 1, skill: "Check every total", example: "Two fictional orders", routine: "Prepare draft" },
  });
  expect(screen().getByText("Check every total")).toBeTruthy();
  expect(screen().getByText("Two fictional orders")).toBeTruthy();
  expect(screen().getByText("Prepare draft")).toBeTruthy();
  expect(screen().getByText(/Rotina pausada/)).toBeTruthy();
  expect(screen().queryByRole("button", { name: "Baixar cópia JSON" })).toBeNull();
  expect(apply).not.toHaveBeenCalled();
});
