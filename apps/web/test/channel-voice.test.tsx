import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { voiceSnapshot } from "@/components/ChannelVoice";
import { ALYA_ID, createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(cleanup);

const event = {
  type: "call.presence" as const,
  state: "join" as const,
  channelId: ENG_ID,
  userId: "guest",
  name: "Sam",
  device: "peer",
  camera: false,
  mic: true,
  orbis: [{ agentId: ALYA_ID, name: "Alya" }],
  speakerId: ALYA_ID,
};
test("presence merges devices without hiding a person who still has one live", () => {
  const rows = new Map([
    ["1", { event, seen: 200 }],
    ["2", { event: { ...event, device: "b" }, seen: 900 }],
  ]);
  expect(voiceSnapshot(rows, 1000).members.map((m) => m.name)).toEqual(["Sam", "Alya"]);
  expect(voiceSnapshot(rows, 25400).members).toHaveLength(2);
  expect(voiceSnapshot(rows, 25901).members).toHaveLength(0);
});
test("channel call shows elapsed time, the speaking Orbi in the sidebar and a join action, then clears on leave", async () => {
  const app = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, {
    api: createFakeApi(seedState({ authConfig: { pilotSurfaces: ["lens"] } })),
  });
  await settle(6);
  const socket = app.sockets.last();
  await act(async () => socket.open());
  await settle(2);
  const push = async (state: "join" | "leave") =>
    act(async () =>
      socket.push({ type: "event", channelId: ENG_ID, event: { ...event, state, startedAt: Date.now() - 64000 } }),
    );
  await push("join");
  await screen().findByText("Chamada em andamento");
  expect(document.querySelector(".ovc-banner time")?.textContent).toMatch(/^1:0/);
  const list = screen().getByRole("list", { name: "Na chamada" });
  expect(within(list).getByText("Alya").closest("li")?.dataset.speaking).toBe("true");
  expect(within(list).getByText("Sam")).toBeTruthy();
  const button = within(document.querySelector(".ovc-banner") as HTMLElement).getByRole("button", { name: "Entrar" });
  const show = HTMLDialogElement.prototype.showModal;
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  try {
    await act(async () => {
      fireEvent.click(button);
    });
    expect(document.querySelector("dialog[open]")).toBeTruthy();
    const permission = screen().getByRole("checkbox", {
      name: /Permitir que os Orbis transcrevam/,
    }) as HTMLInputElement;
    expect(permission.checked).toBe(true);
    await act(async () => {
      fireEvent.click(permission);
    });
    expect(permission.checked).toBe(false);
  } finally {
    HTMLDialogElement.prototype.showModal = show;
  }
  await push("leave");
  expect(document.querySelector(".ovc-banner")).toBeNull();
  expect(document.querySelector(".ovc-roster")).toBeNull();
});
