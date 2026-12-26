import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import type { CrmContact } from "@cyryx-orbit/client";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { ALYA_ID, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

test("CRM keeps unsaved edits on a conflict, refreshes the revision and clears rows on access loss", async () => {
  const api = createFakeApi(seedState());
  const contact: CrmContact = {
    id: "9179ac1c-1880-49bd-8311-64c5fec05610",
    version: 1,
    name: "Cliente fictício",
    status: "active",
    payment: "paid",
    tags: ["Demo"],
    plan: "Anual",
    agentIds: [ALYA_ID],
  };
  let remote = contact;
  let allowed = true;
  const submitted: CrmContact[] = [];
  api.orgs.crm = async () => {
    if (!allowed) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return [remote];
  };
  api.orgs.saveContact = async (_, data) => {
    submitted.push(data);
    if (remote.version !== data.version) throw Object.assign(new Error("Conflict"), { status: 409 });
    return { ...data, version: data.version + 1 };
  };
  const click = async (name: string) => {
    await act(async () => {
      fireEvent.click(screen().getByRole("button", { name }));
    });
    await settle(3);
  };
  await renderApp(`/org/${ORG_ID}/settings`, { api });
  await settle(6);
  await click("Carregar clientes");
  expect(screen().getByText(/Ativo · Anual · Pago · Demo/)).toBeTruthy();
  await click(contact.name);
  const plan = screen().getByLabelText("Plano do cliente") as HTMLInputElement;
  await act(async () => {
    fireEvent.change(plan, { target: { value: "Mensal" } });
  });
  remote = { ...contact, version: 2, plan: "Trimestral" };
  await click("Salvar cliente");
  expect(submitted).toEqual([{ ...contact, plan: "Mensal" }]);
  expect(screen().getByText(/Outra pessoa editou/)).toBeTruthy();
  expect(plan.value).toBe("Mensal");
  await click("Cancelar");
  await click("Carregar clientes");
  expect(screen().getByText(/Ativo · Trimestral · Pago · Demo/)).toBeTruthy();
  allowed = false;
  await click("Carregar clientes");
  expect(screen().queryByText(contact.name)).toBeNull();
  expect(screen().getByText(/Falha de sincronização/)).toBeTruthy();
});
