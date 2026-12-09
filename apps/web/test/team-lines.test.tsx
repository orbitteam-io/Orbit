import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import type { Agent } from "@cyryx-orbit/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ALYA_ID, ARGO_ID, createFakeApi, GENERAL_ID, meWithRole, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(3);
};
const calls = (state: ReturnType<typeof seedState>, method: string) =>
  state.calls.filter((c) => c.method === method).map((c) => c.args.slice(1));
const go = async (state: ReturnType<typeof seedState>, path: string) => {
  await renderApp(`/org/${ORG_ID}/${path}`, { api: createFakeApi(state) });
  await settle(8);
  return state;
};
const team = (state: ReturnType<typeof seedState>, shown: "chart" | "map" | "sectors" | "list") => {
  localStorage.setItem("orbit.team.view", shown);
  return go(state, "team");
};
const pick = async (label: string, option: string) => {
  const field = screen().getByRole("combobox", { name: label });
  field.focus();
  await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
  await click(screen().getByRole("option", { name: option }));
};
/** A drag the browser would make: the data the handlers set, kept for the drop. */
const transfer = () => {
  const data = new Map<string, string>();
  return {
    setData: (k: string, v: string) => data.set(k, v),
    getData: (k: string) => data.get(k) ?? "",
    types: [] as string[],
    dropEffect: "none",
    effectAllowed: "all",
  };
};
const drag = async (from: Element, to: Element) => {
  const dataTransfer = transfer();
  await act(async () => {
    fireEvent.dragStart(from, { dataTransfer });
  });
  await act(async () => {
    fireEvent.dragOver(to, { dataTransfer });
  });
  await act(async () => {
    fireEvent.drop(to, { dataTransfer });
  });
  await settle(4);
};
const BIANCA = "00000000-0000-4000-8000-0000000000b7";
/** Alya reports to Argo; Kepler is the workspace's right hand. */
const lined = () => {
  const state = withRightHand(seedState());
  const alya = state.agents.find((a) => a.id === ALYA_ID);
  if (alya) alya.reportsToAgentId = ARGO_ID;
  return state;
};

describe("Responde a, by clicking (ADR 0148 addendum)", () => {
  test("the agent's page sets it at once and Desfazer puts it back", async () => {
    const state = await go(withRightHand(seedState()), `agents/${ALYA_ID}?tab=settings&sec=identity`);
    expect(document.body.textContent).toContain("Só diz a quem este agente presta contas. Não dá nenhuma permissão.");
    // Kepler is never a choice.
    const field = screen().getByRole("combobox", { name: "Responde a" });
    field.focus();
    await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
    expect(screen().queryByRole("option", { name: "Kepler" })).toBeNull();
    await click(screen().getByRole("option", { name: "Argo" }));
    expect(calls(state, "agents.setLines")).toEqual([[[{ agentId: ALYA_ID, reportsToAgentId: ARGO_ID }]]]);
    // No save bar: it applied.
    expect(screen().queryByRole("region", { name: "Alterações não salvas" })).toBeNull();
    expect(document.body.textContent).toContain("Alya agora responde a Argo");
    await click(screen().getByRole("button", { name: "Desfazer" }));
    expect(calls(state, "agents.setLines").at(-1)).toEqual([[{ agentId: ALYA_ID, reportsToAgentId: null }]]);
  });

  test("a supervisor's page lists who reports to it", async () => {
    await go(lined(), `agents/${ARGO_ID}?tab=settings&sec=identity`);
    expect(document.body.textContent).toContain("Quem responde a Argo");
    expect(document.querySelector(".team-reports")?.textContent).toContain("Alya");
  });

  test("Organograma: the line indented under its supervisor, counted, and Kepler out of it", async () => {
    await team(lined(), "chart");
    const line = document.querySelector(".team-line__reports") as HTMLElement;
    expect(line.textContent).toContain("Alya");
    expect(line.textContent).toContain("1 agente");
    const chip = document.querySelector(".team-kepler-chip") as HTMLElement;
    expect(chip.textContent).toContain("Kepler");
    expect(chip.textContent).toContain("acompanha tudo com você");
  });

  test("Organograma: dragging an agent onto another makes it report there, onto a person clears it", async () => {
    const state = await team(withRightHand(seedState()), "chart");
    const node = (id: string) => document.querySelector(`.team-tree [data-agent-row="${id}"]`) as HTMLElement;
    await drag(node(ALYA_ID), node(ARGO_ID));
    expect(calls(state, "agents.setLines")).toEqual([[[{ agentId: ALYA_ID, reportsToAgentId: ARGO_ID }]]]);
    expect(document.body.textContent).toContain("Alya agora responde a Argo");
    await settle(6);
    const person = document.querySelector(".team-tree .team-node--person") as HTMLElement;
    await drag(node(ALYA_ID), person);
    expect(calls(state, "agents.setLines").at(-1)).toEqual([[{ agentId: ALYA_ID, reportsToAgentId: null }]]);
  });

  test("Mapa: a band of supervisors appears, and dropping an agent on one sets it", async () => {
    const inGeneral = (state: ReturnType<typeof seedState>) => {
      state.agents.push({
        ...(state.agents.find((a) => a.id === ALYA_ID) as Agent),
        id: BIANCA,
        name: "Bianca",
        handle: "bianca",
        reportsToAgentId: null,
      });
      state.channelMembers[GENERAL_ID] = [
        ...(state.channelMembers[GENERAL_ID] ?? []),
        ...[ALYA_ID, ARGO_ID, BIANCA].map((id) => ({ type: "agent", id })),
      ] as never;
      return state;
    };
    const first = await team(inGeneral(withRightHand(seedState())), "map");
    expect(screen().queryByRole("region", { name: "Supervisores" })).toBeNull();
    // With no supervisor yet, a drag offers the agents it may report to: the first one is made on the Mapa too.
    const dataTransfer = transfer();
    await act(async () => {
      fireEvent.dragStart(document.querySelector(`[data-map-agent="${BIANCA}"]`) as HTMLElement, { dataTransfer });
    });
    const offered = screen().getByRole("region", { name: "Supervisores" });
    expect(offered.querySelector(`[data-map-sup="${BIANCA}"]`)).toBeNull();
    const argo = offered.querySelector(`[data-map-sup="${ARGO_ID}"]`) as HTMLElement;
    await act(async () => {
      fireEvent.dragOver(argo, { dataTransfer });
    });
    await act(async () => {
      fireEvent.drop(argo, { dataTransfer });
    });
    await settle(4);
    expect(calls(first, "agents.setLines")).toEqual([[[{ agentId: BIANCA, reportsToAgentId: ARGO_ID }]]]);
    cleanup();
    const state = await team(inGeneral(lined()), "map");
    const band = screen().getByRole("region", { name: "Supervisores" });
    expect(band.textContent).toContain("Argo");
    // Below 720 px the card says it in words.
    expect(document.querySelector(".team-map__reports-to")?.textContent).toBe("Responde a Argo");
    const sup = band.querySelector(`[data-map-sup="${ARGO_ID}"]`) as HTMLElement;
    await drag(document.querySelector(`[data-map-agent="${BIANCA}"]`) as HTMLElement, sup);
    expect(calls(state, "agents.setLines")).toEqual([[[{ agentId: BIANCA, reportsToAgentId: ARGO_ID }]]]);
  });

  test("Setores: the Supervisor row sets every agent of the setor, and Aplicar brings in the one off it", async () => {
    const state = withRightHand(seedState());
    state.agentGroups = [{ id: "g-int", name: "Integrations", agentIds: [ALYA_ID, ARGO_ID] }];
    await team(state, "sectors");
    await pick("Supervisor de Integrations", "Argo");
    // The pick is kept on the setor, and its agents report to it in the same call (ADR 0148 addendum of 2026-12-09).
    expect(calls(state, "agentGroups.setSupervisor")).toEqual([["g-int", ARGO_ID]]);
    expect(state.agents.find((a) => a.id === ALYA_ID)?.reportsToAgentId).toBe(ARGO_ID);
    expect(document.body.textContent).toContain("1 agente de Integrations agora responde a Argo");
    cleanup();
    const off = withRightHand(seedState());
    off.agentGroups = [{ id: "g-int", name: "Integrations", agentIds: [ALYA_ID, ARGO_ID, BIANCA] }];
    off.agents.push({
      ...(off.agents.find((a) => a.id === ALYA_ID) as Agent),
      id: BIANCA,
      name: "Bianca",
      handle: "bianca",
      reportsToAgentId: null,
    });
    const alya = off.agents.find((a) => a.id === ALYA_ID);
    if (alya) alya.reportsToAgentId = ARGO_ID;
    await team(off, "sectors");
    expect(document.body.textContent).toContain("1 agente sem supervisor");
    await click(screen().getByRole("button", { name: "Aplicar" }));
    expect(calls(off, "agentGroups.setSupervisor")).toEqual([["g-int", ARGO_ID]]);
    expect(off.agents.find((a) => a.id === BIANCA)?.reportsToAgentId).toBe(ARGO_ID);
  });

  test("Lista: the row's menu has Responde a, the way without a mouse", async () => {
    const state = await team(withRightHand(seedState()), "list");
    const button = screen().getByRole("button", { name: "Opções de Alya" });
    button.focus();
    await act(async () => {
      fireEvent.keyDown(button, { key: "Enter" });
      fireEvent.keyUp(button, { key: "Enter" });
    });
    await settle(2);
    const menu = screen().getByRole("menu");
    await click(within(menu).getByRole("menuitemradio", { name: "Argo" }));
    expect(calls(state, "agents.setLines")).toEqual([[[{ agentId: ALYA_ID, reportsToAgentId: ARGO_ID }]]]);
  });
});

/**
 * I hold "Edit agents", but Argo answers João, its owner, and someone else, not me: the key doesn't reach it (ADR 0085
 * addendum of 2026-11-17), so I put nobody under it, and no Undo puts anyone back there. Bianca, like Alya, answers
 * everyone. Answering someone besides its owner, Argo isn't private: it is still listed.
 */
const unreached = () => {
  const state = withRightHand(seedState());
  meWithRole(state, ["manage_agents"]);
  const argo = state.agents.find((a) => a.id === ARGO_ID);
  if (argo) argo.audience = { mode: "people", userIds: ["u-someone"] };
  state.agents.push({
    ...(state.agents.find((a) => a.id === ALYA_ID) as Agent),
    id: BIANCA,
    name: "Bianca",
    handle: "bianca",
    reportsToAgentId: null,
  });
  return state;
};
const optionNames = () =>
  screen()
    .getAllByRole("option")
    .map((o) => o.textContent ?? "");

describe("Reports to, under an agent the key doesn't reach", () => {
  test("taking an agent from under it applies with no Undo; under one I manage, Undo is there", async () => {
    const state = unreached();
    const alya = state.agents.find((a) => a.id === ALYA_ID);
    if (alya) alya.reportsToAgentId = ARGO_ID;
    await go(state, `agents/${ALYA_ID}?tab=settings&sec=identity`);
    await pick("Responde a", "Ninguém");
    expect(calls(state, "agents.setLines")).toEqual([[[{ agentId: ALYA_ID, reportsToAgentId: null }]]]);
    expect(document.body.textContent).toContain("Alya não responde mais a um agente");
    // Putting Alya back under Argo would be refused: the server needs who manages the supervisor too.
    expect(screen().queryByRole("button", { name: "Desfazer" })).toBeNull();
    await pick("Responde a", "Bianca");
    expect(calls(state, "agents.setLines").at(-1)).toEqual([[{ agentId: ALYA_ID, reportsToAgentId: BIANCA }]]);
    await click(screen().getByRole("button", { name: "Desfazer" }));
    expect(calls(state, "agents.setLines").at(-1)).toEqual([[{ agentId: ALYA_ID, reportsToAgentId: null }]]);
  });

  test("Departments: the Supervisor offers only agents I manage, keeps the one they report to now, no Apply under it", async () => {
    const state = unreached();
    state.agentGroups = [{ id: "g-int", name: "Integrations", agentIds: [ALYA_ID, BIANCA] }];
    await team(state, "sectors");
    const field = screen().getByRole("combobox", { name: "Supervisor de Integrations" });
    field.focus();
    await act(async () => fireEvent.keyDown(field, { key: "Enter" }));
    const offered = optionNames();
    expect(offered.some((n) => n.includes("Bianca"))).toBe(true);
    expect(offered.some((n) => n.includes("Argo"))).toBe(false);
    cleanup();
    // Alya reports to Argo: still named, and Bianca isn't put under it from here.
    const under = unreached();
    under.agentGroups = [{ id: "g-int", name: "Integrations", agentIds: [ALYA_ID, BIANCA] }];
    const alya = under.agents.find((a) => a.id === ALYA_ID);
    if (alya) alya.reportsToAgentId = ARGO_ID;
    await team(under, "sectors");
    expect(screen().getByRole("combobox", { name: "Supervisor de Integrations" }).textContent).toContain("Argo");
    expect(document.body.textContent).toContain("1 agente sem supervisor");
    expect(screen().queryByRole("button", { name: "Aplicar" })).toBeNull();
    expect(calls(under, "agents.setLines")).toEqual([]);
  });
});
