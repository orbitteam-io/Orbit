import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { createHttpApi } from "@cyryx-orbit/client";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";
import { act, cleanup, fireEvent, waitFor, within } from "@testing-library/react";
import { renderApp, screen, settle } from "./render";

type Fixture = {
  orgId: string;
  channelId: string;
  agentId: string;
  otherId: string;
  messageId: string;
  fetch: (path: string, init: RequestInit) => Promise<Response>;
  denied: (source: string, destination: string) => Promise<number>;
  persisted: () => Promise<{
    agentGroup: string | null;
    channelGroup: string | null;
    archived: boolean;
    active: boolean;
    pausedReason: string | null;
    memberships: string[];
  }>;
  close: () => Promise<void>;
};

const HARNESS = "../../server/test/agent-groups-harness";
const { groupsFixture } = (await import(HARNESS)) as { groupsFixture: () => Promise<Fixture> };
let fixture: Fixture;
beforeAll(async () => {
  fixture = await groupsFixture();
}, 60_000);
setupDom();
afterEach(() => {
  cleanup();
  localStorage.clear();
});
afterAll(async () => fixture?.close());

const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(3);
};
const menu = async (button: HTMLElement) => {
  button.focus();
  await act(async () => {
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.keyUp(button, { key: "Enter" });
  });
  await settle(3);
  return within(screen().getByRole("menu"));
};

test("A06 the team previews impact, merges sectors once and archives and restores the same Orbi", async () => {
  const { orgId, channelId, agentId, otherId, messageId } = fixture;
  const changes: string[] = [];
  const api = createHttpApi({
    fetch: async (path, init) => {
      const response = await fixture.fetch(path, init);
      if (path.endsWith("/merge")) changes.push("merge " + response.status);
      if (path.endsWith("/agents/" + agentId) && init.method === "DELETE") changes.push("archive " + response.status);
      if (path.endsWith("/agents/" + agentId + "/unarchive")) changes.push("restore " + response.status);
      return response;
    },
  });
  const groups = api.agentGroups;
  await groups.create(orgId, { name: "Alpha", agentIds: [agentId, agentId], channelIds: [channelId, channelId] });
  const original = await groups.create(orgId, { name: "Beta", agentIds: [otherId] });
  expect(original.map((g) => [g.name, g.agentIds])).toEqual([
    ["Alpha", [agentId]],
    ["Beta", [otherId]],
  ]);
  const source = original[0]!.id;
  const destination = original[1]!.id;
  const channel = (await api.chat.channels(orgId)).find((c) => c.id === channelId)!;
  expect(channel.groupId).toBe(source);
  const history = async () => {
    const messages = await api.chat.messages(orgId, channelId);
    expect(messages.filter((m) => m.id === messageId)).toMatchObject([{ body: "Registro A06" }]);
  };
  const before = await fixture.persisted();
  expect(before).toMatchObject({ agentGroup: source, channelGroup: source, archived: false, active: true });
  expect(before.memberships).toHaveLength(1);
  await history();
  localStorage.setItem("orbit.team.view", "sectors");
  const { router } = await renderApp("/org/" + orgId + "/team", { api });
  const timeout = { timeout: 10_000 };
  const preview = async (action: string) => {
    const dialog = screen().getByRole("dialog");
    const button = () => within(dialog).getByRole("button", { name: action }) as HTMLButtonElement;
    await waitFor(() => {
      expect(dialog.textContent).toContain("#" + channel.name);
      expect(dialog.textContent).toContain("Resumo A06");
      expect(button().disabled).toBe(false);
    }, timeout);
    return button();
  };
  // A hidden page remains inaccessible while a modal dialog or dropdown owns focus.
  // Assert the transition separately so a stuck modal is not reported as a missing agent action.
  const released = (step: string) =>
    waitFor(() => {
      const overlays = [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"]')].map(
        (el) => [el.getAttribute("role"), el.getAttribute("data-state"), el.querySelector("h2")?.textContent],
      );
      expect({ step, overlays, locked: document.body.hasAttribute("data-scroll-locked") }).toEqual({
        step,
        overlays: [],
        locked: false,
      });
    }, timeout);
  // A newly registered owner gets the crew's greeting after the directory loads.
  // Finish that first visit before opening menus, so it cannot take focus between the two archive previews.
  const greeting = await screen().findByRole("dialog", { name: /^Boas-vindas a bordo/ }, timeout);
  expect(greeting.classList.contains("first-arrival")).toBe(true);
  await click(within(greeting).getByRole("button", { name: "Vamos lá" }));
  await released("after first arrival");
  expect(changes).toEqual([]);
  const options = () =>
    within(screen().getByRole("region", { name: "Setores" })).getByRole("button", { name: "Opções de Alpha" });
  for (const confirm of [false, true]) {
    await waitFor(() => expect(options()).toBeTruthy(), timeout);
    const actions = await menu(options());
    await click(actions.getByRole("menuitem", { name: "Mesclar com / Excluir setor" }));
    const dialog = within(screen().getByRole("dialog"));
    const select = dialog.getByRole("combobox", { name: "Mesclar com" });
    await act(async () => fireEvent.change(select, { target: { value: destination } }));
    const button = await preview("Mesclar com");
    expect(changes).toEqual([]);
    await click(confirm ? button : dialog.getByRole("button", { name: "Cancelar" }));
    await released(confirm ? "after merge" : "after cancelling merge");
    if (!confirm) {
      expect(changes).toEqual([]);
      expect(await fixture.denied(source, destination)).toBe(403);
      expect(await groups.list(orgId)).toEqual(original);
      expect(await fixture.persisted()).toEqual(before);
    }
  }
  await waitFor(() => expect(changes).toEqual(["merge 200"]), timeout);
  const merged = { ...before, agentGroup: destination, channelGroup: destination };
  expect(await fixture.persisted()).toEqual(merged);
  const order = [{ id: destination, name: "Beta", agentIds: [otherId, agentId] }];
  expect(await groups.list(orgId)).toMatchObject(order);
  await history();

  await act(() => router.navigate({ to: "/org/$orgId/agents/$agentId", params: { orgId, agentId } }));
  await waitFor(() => expect(router.state.location.pathname).toBe("/org/" + orgId + "/agents/" + agentId), timeout);
  const more = () => screen().getByRole("button", { name: "Mais ações" });
  for (const confirm of [false, true]) {
    await waitFor(() => expect(more()).toBeTruthy(), timeout);
    const actions = await menu(more());
    await click(actions.getByRole("menuitem", { name: /^Arquivar .*Deimos$/ }));
    const button = await preview("Arquivar");
    expect(changes).toEqual(["merge 200"]);
    await click(confirm ? button : within(screen().getByRole("dialog")).getByRole("button", { name: "Cancelar" }));
    if (!confirm) {
      await released("after cancelling archive");
      expect(changes).toEqual(["merge 200"]);
      expect(await fixture.persisted()).toEqual(merged);
    }
  }
  const undo = () => screen().getByRole("button", { name: "Desfazer" });
  await waitFor(() => expect(undo()).toBeTruthy(), timeout);
  expect(changes).toEqual(["merge 200", "archive 204"]);
  expect(await fixture.persisted()).toEqual({
    ...merged,
    archived: true,
    active: false,
    pausedReason: "agent_archived",
  });
  await click(undo());
  await waitFor(() => expect(changes).toEqual(["merge 200", "archive 204", "restore 204"]), timeout);
  await waitFor(() => expect(router.state.location.pathname).toBe("/org/" + orgId + "/agents/" + agentId), timeout);
  expect(await fixture.persisted()).toEqual(merged);
  expect(await groups.list(orgId)).toMatchObject(order);
  await history();
}, 90_000);
