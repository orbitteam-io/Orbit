import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent } from "@testing-library/react";
import { AccountSection } from "@/components/AccountSettings";
import { createFakeApi, seedState } from "./fake-api";
import { renderPage, screen, settle } from "./render";

afterEach(() => cleanup());

test("account protects the current session and recovers from a failed revocation", async () => {
  const api = createFakeApi(seedState());
  const signedInAt = new Date().toISOString();
  const ids: string[] = [];
  api.account.signIns = async () => [
    { id: "here", device: "Laptop", signedInAt, current: true },
    ...(ids.length < 2 ? [{ id: "away", device: "Tablet", signedInAt, current: false }] : []),
  ];
  api.account.endSignIn = async (id) => {
    ids.push(id);
    if (ids.length === 1) throw new Error("offline");
  };
  await renderPage(<AccountSection />, { api, org: true });
  const press = async (name: string) => {
    await act(async () => fireEvent.click(screen().getByText(name)));
    await settle(4);
  };
  await press("Sessões ativas");
  expect(screen().getByText("Esta sessão")).toBeDefined();
  await press("Encerrar sessão");
  await press("Cancelar");
  expect(ids).toEqual([]);
  await press("Encerrar sessão");
  await press("Confirmar encerramento");
  expect(screen().getByText(/Não foi possível atualizar as sessões/)).toBeDefined();
  await press("Encerrar sessão");
  await press("Confirmar encerramento");
  expect(ids).toEqual(["away", "away"]);
  expect(screen().queryByText("Tablet")).toBeNull();
  expect(screen().getByText("Laptop")).toBeDefined();
});
