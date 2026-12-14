import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import type { Message } from "@cyryx-orbit/client";
import { FIRST_AREAS } from "@cyryx-orbit/client/lib/first-areas";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { deliveryMessage } from "@/lib/first-delivery";
import { beginFirstRun, firstReplyKey, markFirstReply, startedFirstRun } from "@/lib/first-reply-time";
import { setNewShellLook } from "@/lib/shell-look";
import { ALYA_ID, createFakeApi, type FakeState, ORG_ID, seedState, withRightHand } from "./fake-api";
import { notification } from "./fakes/notifications";
import { renderApp, screen, settle } from "./render";

/*
 * The first delivery on the welcome wizard's last step (ADR 0264, addendum of 2026-11-27; ADR 0160): once it fired, its
 * row leads the list, still being made (the working sign, where it will say it's done) or done (its one-line summary,
 * from the reply the server marked `meta.firstDelivery`); the main button then leads to its conversation. Not fired
 * yet (no plan or no AI), no row: the wizard ends as it always did.
 */

// Each scenario starts with a new workspace, even when another suite has already finished the tour.
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setNewShellLook(false);
});

afterEach(() => {
  cleanup();
  setNewShellLook(false);
  localStorage.clear();
  sessionStorage.clear();
});

const IDA = "agent-ida";
const DM = "dm-ida";
const SUMMARY = "12 e-mails pedem resposta. 3 com rascunho.";

const wizard = () => screen().getByRole("dialog") as HTMLElement;
const press = async (name: string | RegExp, rounds = 4) => {
  await act(async () => fireEvent.click(within(wizard()).getByRole("button", { name })));
  await settle(rounds);
};
const row = () => wizard().querySelector(".wiz-board__delivery") as HTMLElement | null;

/** Acme right after Walter's onboarding: Ida, his first agent, in his DM; her first delivery `fired` or not. */
const after = (fired: boolean, reply?: string) => {
  const state = withRightHand(seedState());
  const alya = state.agents.find((a) => a.id === ALYA_ID) as FakeState["agents"][number];
  state.agents.push({
    ...alya,
    id: IDA,
    name: "Ida",
    handle: "ida",
    role: "Atendimento",
    ownerUserId: "u-walter",
    appearance: FIRST_AREAS.support.look,
  });
  state.dms.push({ channelId: DM, with: { type: "agent", id: IDA, name: "Ida", handle: "ida" }, unread: 0 });
  state.channelMembers[DM] = [
    { type: "person", id: "u-walter" },
    { type: "agent", id: IDA },
  ];
  const at = new Date().toISOString();
  state.firstDelivery = {
    agentId: IDA,
    area: "support",
    task: "Leia os e-mails dos últimos 7 dias.",
    armedAt: at,
    firedAt: fired ? at : null,
    runId: fired ? "run-first" : null,
    rest: null,
  };
  if (reply !== undefined)
    state.messages.push({
      id: "m-first",
      channelId: DM,
      threadId: null,
      author: { type: "agent", id: IDA },
      body: "Oi, Walter. Li os e-mails dos últimos 7 dias: 12 pedem resposta.",
      mentionedAgentIds: [],
      agentRunId: "run-first",
      createdAt: at,
      meta: { firstDelivery: { summary: reply } },
    });
  return state;
};
/** The onboarding's landing: the DM with the first agent, on the welcome wizard alone, taken to its last step. */
const land = async (state: FakeState) => {
  const r = await renderApp(`/org/${ORG_ID}/dm/agent/${IDA}?arrival=beta`, { api: createFakeApi(state) });
  await settle(10);
  for (let n = 1; n < 7; n++) await press(/^(Próximo|Conhecer o Orbit)/, n === 6 ? 8 : 2);
  return r;
};

describe("the first delivery on the welcome wizard's last step (ADR 0264)", () => {
  test("open the first reply from the first screen, without sending another task", async () => {
    const state = after(true, SUMMARY);
    const { router } = await renderApp(`/org/${ORG_ID}/dm/agent/${IDA}?arrival=beta`, { api: createFakeApi(state) });
    await settle(12);
    expect(wizard().querySelector(".kg-delivery")?.textContent).toContain("Ida respondeu");
    await press(/Ida respondeu/, 10);
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${IDA}`);
    expect(state.calls.filter((c) => c.method === "firstAgents.keepDelivery")).toHaveLength(0);
  });
  test("a returning user who chose the shortcut can still start the tour", async () => {
    localStorage.setItem("orbit.welcome.quick.u-walter", "1");
    await renderApp(`/org/${ORG_ID}/dm/agent/${IDA}?arrival=beta`, { api: createFakeApi(after(false)) });
    await settle(10);
    expect(wizard().querySelector(".wiz__art")?.getAttribute("data-step")).toBe("ready");
    await press("Voltar");
    await press("Conhecer o Orbit");
    expect(wizard().querySelector(".wiz__art")?.getAttribute("data-step")).toBe("computer");
    expect(localStorage.getItem("orbit.welcome.quick.u-walter")).toBeNull();
  });
  test("still being made: the agent at work, where it will say so, and the button to its conversation", async () => {
    await land(after(true));
    expect(wizard().querySelector(".wiz__title")?.textContent).toBe("Tudo pronto para começar");
    const delivery = row();
    expect(delivery?.getAttribute("data-state")).toBe("working");
    // First in the list, the agent's face beside it, the working sign at its end.
    expect(wizard().querySelector(".wiz-board > li")).toBe(delivery);
    expect(delivery?.querySelector(".wiz-board__face")).not.toBeNull();
    expect(delivery?.querySelector(".ac-pixspin")).not.toBeNull();
    expect(delivery?.querySelector(".wiz-board__text")?.textContent).toBe(
      "A Ida ainda está trabalhandoEla avisa nesta conversa quando terminar.",
    );
    expect(within(wizard()).getByRole("button", { name: /^Ir para a conversa/ })).toBeTruthy();
  });

  test("done: its summary from the reply marked as the first delivery; Ver a entrega closes the wizard on it", async () => {
    const { router } = await land(after(true, SUMMARY));
    const delivery = row();
    expect(delivery?.getAttribute("data-state")).toBe("done");
    expect(delivery?.querySelector(".ac-pixspin")).toBeNull();
    expect(delivery?.querySelector(".wiz-board__text")?.textContent).toBe(
      `A primeira entrega da Ida está pronta${SUMMARY}`,
    );
    await press(/^Ver a entrega/, 10);
    expect(screen().queryByRole("dialog")).toBeNull();
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${IDA}`);
  });

  test("preview: a reply about missing access is not evidence of completion", async () => {
    setNewShellLook(true);
    await land(after(true, "Acesso ao CRM pendente"));
    expect(row()?.getAttribute("data-state")).toBe("replied");
    expect(row()?.textContent).toContain("Acesso ao CRM pendente");
    expect(row()?.textContent).toContain("respondeu");
    expect(row()?.textContent).not.toContain("está pronta");
    expect(within(wizard()).getByRole("button", { name: /^Ir para a conversa/ })).toBeTruthy();
  });

  test("not fired yet (no plan or no AI): no row, and the wizard ends on its own button", async () => {
    await land(after(false));
    expect(row()).toBeNull();
    expect(within(wizard()).getByRole("button", { name: /^Começar/ })).toBeTruthy();
    expect(within(wizard()).queryByRole("button", { name: /^Ir para a conversa/ })).toBeNull();
  });

  test("the reply that is the delivery: the agent's newest one the server marked, never a person's", () => {
    const message = (id: string, author: Message["author"], meta?: Message["meta"]): Message => ({
      id,
      channelId: DM,
      threadId: null,
      author,
      body: "…",
      mentionedAgentIds: [],
      agentRunId: null,
      createdAt: new Date().toISOString(),
      ...(meta ? { meta } : {}),
    });
    const marked = { firstDelivery: { summary: SUMMARY } };
    const list = [
      message("a", { type: "agent", id: IDA }, marked),
      message("b", { type: "person", id: "u-walter" }, marked),
      message("c", { type: "agent", id: IDA }),
      message("d", { type: "agent", id: ALYA_ID }, marked),
    ];
    expect(deliveryMessage(list, IDA)?.id).toBe("a");
    expect(deliveryMessage([...list, message("e", { type: "agent", id: IDA }, marked)], IDA)?.id).toBe("e");
    expect(deliveryMessage(undefined, IDA)).toBeNull();
    expect(deliveryMessage(list, "agent-other")).toBeNull();
  });
});

test("the first task follows its waiting notification to the right conversation", async () => {
  const state = after(true);
  state.notifications = [
    notification({
      id: "needs-ida",
      kind: "agent_question",
      waiting: true,
      actors: [{ id: IDA, type: "agent" }],
      source: { channelId: DM, messageId: "m", questionId: "q" },
    }),
  ];
  const { router } = await renderApp(`/org/${ORG_ID}/dm/agent/${ALYA_ID}?arrival=beta`, { api: createFakeApi(state) });
  await settle(12);
  expect(wizard().querySelector(".kg-delivery")?.textContent).toContain("Ida precisa de uma resposta");
  await press(/Ida precisa/, 10);
  expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${IDA}`);
  expect(state.calls.filter((c) => c.method === "notifications.read").map((c) => c.args)).toContainEqual([
    ORG_ID,
    "needs-ida",
    true,
  ]);
  expect(state.calls.filter((c) => c.method === "firstAgents.keepDelivery")).toHaveLength(0);
});

test("a minute without confirmation leaves a route to the conversation, not a false live indicator", async () => {
  const state = after(true);
  if (state.firstDelivery) state.firstDelivery.firedAt = new Date(Date.now() - 75000).toISOString();
  await renderApp(`/org/${ORG_ID}/dm/agent/${IDA}?arrival=beta`, { api: createFakeApi(state) });
  await settle(12);
  const card = wizard().querySelector(".kg-delivery");
  expect(card?.getAttribute("data-state")).toBe("check");
  expect(card?.textContent).toContain("Veja o andamento");
  expect(state.calls.filter((c) => c.method === "firstAgents.keepDelivery")).toHaveLength(0);
});
test("a reply from another run never marks this first task as done", async () => {
  const state = after(true, SUMMARY);
  const m = state.messages.find((item) => item.id === "m-first");
  if (m) m.agentRunId = "another";
  await renderApp(`/org/${ORG_ID}/dm/agent/${IDA}?arrival=beta`, { api: createFakeApi(state) });
  await settle(12);
  expect(wizard().querySelector(".kg-delivery")?.getAttribute("data-state")).toBe("working");
});
test("first reply is visible from welcome and only time is stored for this profile in this tab", async () => {
  beginFirstRun("u-walter", null, Date.now() - 500);
  beginFirstRun("u-walter", ORG_ID);
  await renderApp(`/org/${ORG_ID}/dm/agent/${IDA}?arrival=beta`, { api: createFakeApi(after(true, SUMMARY)) });
  await settle(12);
  expect(wizard().querySelector(".kg-summary")?.textContent).toBe(SUMMARY);
  const result = JSON.parse(sessionStorage.getItem(firstReplyKey("u-walter", ORG_ID)) ?? "{}");
  expect(result.under60s).toBe(true);
  expect(result.elapsedMs).toBeGreaterThanOrEqual(500);
  expect(Object.keys(result).sort()).toEqual(["elapsedMs", "under60s"]);
});
test("timing survives a refresh, excludes other accounts and expires without an invented result", () => {
  beginFirstRun("mia", null, 100);
  beginFirstRun("mia", "a", 220);
  beginFirstRun("mia", "a", 540);
  expect(startedFirstRun("mia", "a", 550)).toBe(100);
  expect(startedFirstRun("mia", "b", 550)).toBeNull();
  expect(startedFirstRun("other", "a", 550)).toBeNull();
  markFirstReply("mia", "a", 60100);
  markFirstReply("mia", "a", 90100);
  expect(JSON.parse(sessionStorage.getItem(firstReplyKey("mia", "a")) ?? "{}")).toEqual({
    elapsedMs: 60000,
    under60s: false,
  });
  beginFirstRun("mia", "b", 600);
  expect(startedFirstRun("mia", "b", 3600601)).toBeNull();
});
