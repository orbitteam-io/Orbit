import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { createHttpApi } from "@cyryx-orbit/client";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { renderApp, settle } from "./render";

type Fixture = {
  orgId: string;
  channelId: string;
  agentId: string;
  otherId: string;
  itemId: string;
  id: string;
  messageId: string;
  fetch: (path: string, init: RequestInit) => Promise<Response>;
  clean: (text: string) => boolean;
  authority: () => Promise<{ visible: boolean; result: string }>;
  history: () => Promise<{ audit: boolean; card: boolean }>;
  close: () => Promise<void>;
};

const HARNESS = "../../server/test/saved-card-harness";
const { savedCardFixture } = (await import(HARNESS)) as { savedCardFixture: () => Promise<Fixture> };
let fixture: Fixture;
beforeAll(async () => {
  fixture = await savedCardFixture();
}, 60_000);
setupDom();
afterEach(() => cleanup());
afterAll(async () => fixture?.close());

test("A03 the saved card grants one identified Orbi revocable access without exposing the value", async () => {
  const { orgId, channelId, id, agentId, otherId, itemId, messageId } = fixture;
  const decisions: number[] = [];
  const connect = () =>
    createHttpApi({
      fetch: async (path, init) => {
        const response = await fixture.fetch(path, init);
        if (path.endsWith(`/secret-requests/${id}/share`)) decisions.push(response.status);
        return response;
      },
    });
  const api = connect();
  const blocked = { visible: false, result: "not_shared" };
  expect(otherId).not.toBe(agentId);
  expect(await fixture.authority()).toEqual(blocked);
  const choices = await api.secrets.saved(orgId, id);
  expect(choices).toHaveLength(1);
  expect(choices[0]).toMatchObject({ id: itemId, title: "QA pedidos" });
  const choice = { id: itemId, revision: choices[0]!.revision, agentId };
  await expect(api.secrets.share(orgId, id, { ...choice, agentId: otherId })).rejects.toMatchObject({ status: 409 });
  expect(decisions).toEqual([409]);
  expect(await fixture.authority()).toEqual(blocked);
  expect(await api.secrets.get(orgId, id)).toMatchObject({ agentId, status: "pending", messageId });

  await renderApp(`/org/${orgId}/c/${channelId}`, { api });
  const card = () => document.querySelector<HTMLElement>(`[data-ask-id="${id}"]`);
  const button = (name: string) => within(card()!).getByRole("button", { name });
  const click = async (el: Element) => {
    await act(async () => fireEvent.click(el));
    await settle(3);
  };
  await waitFor(() => expect(card()).not.toBeNull(), { timeout: 10_000 });
  await waitFor(() => expect(button("Usar cofre pessoal")).toBeTruthy(), { timeout: 10_000 });
  await click(button("Usar cofre pessoal"));
  await waitFor(() => expect(button("QA pedidos")).toBeTruthy(), { timeout: 10_000 });
  const confirm = () => within(card()!).getByRole("group", { name: /Deimos.*QA pedidos/ });
  await click(button("QA pedidos"));
  expect(confirm().textContent).toContain("até você revogar");
  expect(fixture.clean(document.body.textContent ?? "")).toBe(true);
  await click(within(confirm()).getByRole("button", { name: "Cancelar" }));
  expect(decisions).toEqual([409]);
  expect(await fixture.authority()).toEqual(blocked);
  await click(button("QA pedidos"));
  await click(within(confirm()).getByRole("button", { name: "Enviar" }));
  await waitFor(() => expect(decisions).toEqual([409, 200]), { timeout: 10_000 });
  await waitFor(() => expect(document.body.textContent).toContain("Acesso ao cofre confirmado para Deimos"), {
    timeout: 10_000,
  });
  expect(fixture.clean(document.body.textContent ?? "")).toBe(true);
  expect(await fixture.authority()).toEqual({ visible: true, result: "exact" });
  const fresh = connect();
  if (!fresh.vault) throw new Error("Vault client missing");
  const selected = (await fresh.vault.overview(orgId)).items.find((i) => i.id === itemId);
  expect(selected?.access).toMatchObject({ allAgents: false, agentIds: [agentId] });
  expect(await fresh.secrets.get(orgId, id)).toMatchObject({
    agentId,
    status: "canceled",
    endReason: "vault",
    publicKey: null,
  });
  await fresh.vault.update(orgId, itemId, {
    access: { everyone: false, userIds: [], roleIds: [], allAgents: false, agentIds: [] },
  });
  expect(await fixture.authority()).toEqual(blocked);
  await expect(fresh.secrets.share(orgId, id, choice)).rejects.toMatchObject({ status: 409 });
  expect(await fixture.authority()).toEqual(blocked);
  const original = (await connect().chat.messages(orgId, channelId)).find((m) => m.id === messageId);
  expect(original?.meta?.secretRequest).toMatchObject({ id, agentId, endReason: "vault", publicKey: null });
  expect(await fixture.history()).toEqual({ audit: true, card: true });
  expect(decisions).toEqual([409, 200, 409]);
}, 90_000);
