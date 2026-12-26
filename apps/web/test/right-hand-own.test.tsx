import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, KEPLER_ID, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/**
 * What Kepler does by itself, on its page (ADR 0177): the daily card for everyone and the weekly one for admins, each
 * with when it comes, then a switch per feature the server has built, and none for one it has not.
 */

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

test("private inbox expands on request and snoozes a single item at the displayed revision", async () => {
  const state = withRightHand(seedState());
  state.teamWeek = {
    agendaInbox: {
      rev: 7,
      paused: false,
      canUndo: false,
      agentId: KEPLER_ID,
      agent: "Kepler",
      sources: [],
      items: [
        {
          id: "one",
          agentId: KEPLER_ID,
          kind: "mail",
          source: "box",
          title: "Revisão fictícia",
          at: "2026-12-21T12:00:00Z",
          status: "open",
          until: null,
        },
      ],
    },
  };
  const own = await open(state);
  expect(own.queryByText(/Revisão fictícia/)).toBeNull();
  await act(async () => fireEvent.click(own.getByRole("button", { name: /Revisar/ })));
  expect(own.getByText(/Revisão fictícia/)).toBeTruthy();
  await act(async () => fireEvent.click(own.getByRole("button", { name: "Adiar 1 hora" })));
  await settle(4);
  expect(saved(state, "orgs.setTeamWeek").at(-1)).toEqual({
    agendaChange: { rev: 7, op: "snooze", id: "one", hours: 1 },
  });
});

const open = async (state: FakeState) => {
  await renderApp(`/org/${ORG_ID}/agents/${KEPLER_ID}`, { api: createFakeApi(state) });
  await settle(8);
  const heading = [...document.querySelectorAll(".rh-group .ac-grouphead__title")].find(
    (h) => h.textContent === "O que o Kepler faz por conta própria",
  );
  return within(heading?.closest(".rh-group") as HTMLElement);
};
const saved = (state: FakeState, method: string) =>
  state.calls.filter((c) => c.method === method).map((c) => c.args[1]);

const flip = async (own: ReturnType<typeof within>, name: string) => {
  await act(async () => fireEvent.click(own.getByRole("switch", { name })));
  await settle(4);
};
const on = (own: ReturnType<typeof within>, name: string) =>
  own.getByRole("switch", { name }).getAttribute("aria-checked");

test("an admin sets when each card comes and stops either with its row's switch, and sees no switch of a feature not built", async () => {
  const state = withRightHand(seedState());
  const own = await open(state);
  const day = own.getByRole("group", { name: "Resumo do dia" });
  const week = own.getByRole("group", { name: "Semana da equipe" });
  // The daily card has an hour, the weekly one a day and an hour.
  expect(within(day).getAllByRole("combobox")).toHaveLength(1);
  expect(within(week).getAllByRole("combobox")).toHaveLength(2);
  // Each card's row ends in a switch, as every other row would: no button stops a card.
  expect(own.getAllByRole("switch").map((s) => s.getAttribute("aria-label"))).toEqual([
    "Resumo do dia",
    "Semana da equipe",
  ]);
  expect([on(own, "Resumo do dia"), on(own, "Semana da equipe")]).toEqual(["true", "true"]);
  expect(own.queryByRole("button", { name: "Parar de receber" })).toBeNull();
  // The selects stand before the switch, on the row's own line: nothing of the row goes under its name.
  const row = day.closest(".settings-row") as HTMLElement;
  expect(day.parentElement?.className).toBe("settings-row__value");
  expect(row.querySelector(".settings-row__status")).toBeNull();
  expect(within(row).getByRole("button", { name: "Sobre Resumo do dia" })).toBeTruthy();

  await act(async () => fireEvent.click(within(day).getByRole("combobox")));
  await settle(2);
  await act(async () => fireEvent.click(screen().getByRole("option", { name: "7:00" })));
  await settle(4);
  expect(saved(state, "orgs.setTeamWeek")).toEqual([{ dayHour: 7 }]);

  // The switch saves what the button it replaced saved: the card's own stop.
  await flip(own, "Resumo do dia");
  expect(saved(state, "orgs.setTeamWeek").at(-1)).toEqual({ dayOff: true });
  // Stopped: its hour leaves the row, its switch brings it back, and the weekly card is as it was.
  expect(on(own, "Resumo do dia")).toBe("false");
  expect(own.queryByRole("group", { name: "Resumo do dia" })).toBeNull();
  expect(own.getByRole("group", { name: "Semana da equipe" })).toBeTruthy();
  await flip(own, "Resumo do dia");
  expect(saved(state, "orgs.setTeamWeek").at(-1)).toEqual({ dayOff: false });
  expect(own.getByRole("group", { name: "Resumo do dia" })).toBeTruthy();
  await flip(own, "Semana da equipe");
  expect(saved(state, "orgs.setTeamWeek").at(-1)).toEqual({ weekOff: true });
  expect(on(own, "Semana da equipe")).toBe("false");
});

test("the agenda picker saves only the private alert level", async () => {
  const state = withRightHand(seedState());
  state.teamWeek = { agendaLevel: 0, dayOff: false, weekOff: false };
  const own = await open(state);
  const picker = () => own.getByRole("combobox", { name: "Alertas proativos da agenda" });
  for (const [name, agendaLevel] of [
    ["Baixo · 15 minutos", 1],
    ["Normal · 30 minutos", 2],
    ["Alto · 60 minutos", 3],
    ["Desativados", 0],
  ] as const) {
    await act(async () => fireEvent.click(picker()));
    await settle(2);
    await act(async () => fireEvent.click(screen().getByRole("option", { name })));
    await settle(4);
    expect(saved(state, "orgs.setTeamWeek").at(-1)).toEqual({ agendaLevel });
  }
});

test("each feature the server has shows its switch: the person's own, and the workspace's for who configures it", async () => {
  const state = withRightHand(seedState());
  state.teamWeek = { switches: ["digest", "reminders", "teamWatch", "welcomePeople"], remindOff: true };
  const own = await open(state);
  const names = own.getAllByRole("switch").map((s) => s.getAttribute("aria-label"));
  expect(names).toEqual([
    "Resumo do dia",
    "Semana da equipe",
    "Resumir aprovações esperando",
    "Lembrar o que combinamos",
    "Cuidar da equipe",
    "Dar boas-vindas a quem entra",
  ]);
  expect([
    on(own, "Resumir aprovações esperando"),
    on(own, "Lembrar o que combinamos"),
    on(own, "Cuidar da equipe"),
  ]).toEqual(["true", "false", "true"]);
  // The workspace's say who they are for before their switch: every row of the card is one line of one shape.
  const watch = own.getByRole("switch", { name: "Cuidar da equipe" }).closest(".settings-row") as HTMLElement;
  expect(watch.querySelector(".settings-row__value")?.textContent).toBe("Para todo o workspace");
  expect(within(watch).getByRole("button", { name: "Sobre Cuidar da equipe" })).toBeTruthy();
  const rows = [...(watch.parentElement?.children ?? [])];
  expect(rows).toHaveLength(6);
  for (const r of rows) {
    expect(r.className).toBe("settings-row ac-actrow settings-row--lead settings-row--toggle");
    expect(r.querySelector(".settings-row__status")).toBeNull();
  }

  await flip(own, "Resumir aprovações esperando");
  expect(saved(state, "orgs.setTeamWeek")).toEqual([{ digestOff: true }]);
  await flip(own, "Cuidar da equipe");
  expect(saved(state, "orgs.updateSettings")).toEqual([{ teamWatch: false }]);
  expect(on(own, "Cuidar da equipe")).toBe("false");
});

test("someone who administers nothing has the daily card and their own switches only", async () => {
  const state = withRightHand(seedState());
  if (state.me?.organizations[0]) state.me.organizations[0].role = "member";
  state.teamWeek = { switches: ["digest", "teamWatch", "welcomePeople"] };
  const own = await open(state);
  expect(own.getByRole("group", { name: "Resumo do dia" })).toBeTruthy();
  expect(own.queryByRole("group", { name: "Semana da equipe" })).toBeNull();
  expect(own.getAllByRole("switch").map((s) => s.getAttribute("aria-label"))).toEqual([
    "Resumo do dia",
    "Resumir aprovações esperando",
  ]);
  expect(screen().queryByText("Para todo o workspace")).toBeNull();
});

test("on a server from before the two cards, a stop and a start are saved in the words it knows", async () => {
  const state = withRightHand(seedState());
  // What that server answers: its one card (here the daily, in place of the weekly) and none of the new fields.
  state.teamWeek = { weekOff: undefined, dayOff: undefined, off: false, daily: true, hour: 9 } as FakeState["teamWeek"];
  const own = await open(state);
  expect([on(own, "Resumo do dia"), on(own, "Semana da equipe")]).toEqual(["true", "false"]);
  await flip(own, "Resumo do dia");
  expect(saved(state, "orgs.setTeamWeek")).toEqual([{ off: true }]);
  expect(on(own, "Resumo do dia")).toBe("false");
  await flip(own, "Semana da equipe");
  expect(saved(state, "orgs.setTeamWeek").at(-1)).toEqual({ off: false, daily: false });
  expect(on(own, "Semana da equipe")).toBe("true");
});
