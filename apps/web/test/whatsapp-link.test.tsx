import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { ApiError, type WhatsAppLink } from "@cyryx-orbit/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ALYA_ID, ARGO_ID, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(4);
};

const linked = (over: Partial<WhatsAppLink> = {}): WhatsAppLink => ({
  id: "wa-link-1",
  orgId: ORG_ID,
  orgName: "Acme",
  keyHint: "WXYZ",
  display: "5511900000001",
  profileName: "Ana",
  waitingFirstMessage: false,
  failure: null,
  confirmedAt: new Date().toISOString(),
  lastSeenAt: null,
  pinSet: false,
  agent: null,
  ...over,
});

/** Configurações › Notificações, with WhatsApp's agents on (`whatsapp`) or off (undefined). */
async function notifications(whatsapp: ReturnType<typeof seedState>["whatsapp"]) {
  const state = seedState();
  state.whatsapp = whatsapp;
  const app = await renderApp(`/org/${ORG_ID}/settings/notifications`, { api: createFakeApi(state) });
  await settle(6);
  const row = () =>
    (document.querySelector("#notice-whatsapp-help, #notice-whatsapp-status")?.closest(".settings-row") as
      | HTMLElement
      | undefined) ?? null;
  return { state, app, row };
}

const calls = (state: ReturnType<typeof seedState>, method: string) =>
  state.calls.filter((c) => c.method === method).map((c) => c.args);

describe("WhatsApp's row in Notificações", () => {
  test("hidden where the server doesn't carry WhatsApp's agents, and never asked there", async () => {
    const off = await notifications(undefined);
    expect(off.row()).toBeNull();
    expect(calls(off.state, "surfaces.whatsapp")).toHaveLength(0);
  });

  test("Conectar walks through WhatsApp's own steps, checks the pasted key and says what's next", async () => {
    const { state, row } = await notifications({ link: null });
    const r = row() as HTMLElement;
    expect(r.querySelector(".settings-row__label")?.textContent).toBe("WhatsApp");
    await click(within(r).getByRole("button", { name: "Conectar" }));
    const dialog = screen().getByRole("dialog");
    expect(dialog.textContent).toContain("Configurações\u00a0›\u00a0Agentes");
    const connect = within(dialog).getByRole("button", { name: "Conectar" }) as HTMLButtonElement;
    expect(connect.disabled).toBe(true);
    const field = within(dialog).getByLabelText("Chave de API");
    await act(async () => fireEvent.change(field, { target: { value: "  wa_agent_key_0123456789WXYZ " } }));
    await click(connect);
    expect(calls(state, "surfaces.linkWhatsApp")).toEqual([[{ orgId: ORG_ID, apiKey: "wa_agent_key_0123456789WXYZ" }]]);
    expect(screen().getByRole("dialog").textContent).toContain("WhatsApp conectado");
  });

  test("a key WhatsApp refused shows why under the field, and the dialog stays to paste another", async () => {
    const { row } = await notifications({
      link: null,
      linkError: new ApiError(400, "whatsapp.key_refused", "WhatsApp didn't accept this key"),
    });
    await click(within(row() as HTMLElement).getByRole("button", { name: "Conectar" }));
    const dialog = screen().getByRole("dialog");
    await act(async () =>
      fireEvent.change(within(dialog).getByLabelText("Chave de API"), { target: { value: "wa_agent_key_bad_000000" } }),
    );
    await click(within(dialog).getByRole("button", { name: "Conectar" }));
    expect(screen().getByRole("dialog").textContent).toContain("O WhatsApp não aceitou essa chave");
  });

  test("linked: who WhatsApp says wrote, the wait for the first message, a refused key, the PIN and Desvincular", async () => {
    await notifications({
      link: linked({ waitingFirstMessage: true, display: null, profileName: null }),
    });
    expect(document.getElementById("notice-whatsapp-status")?.textContent).toContain("no WhatsApp para terminar");
    cleanup();
    const refused = await notifications({ link: linked({ failure: "auth" }) });
    expect(document.getElementById("notice-whatsapp-status")?.textContent).toContain("parou de aceitar a chave");
    expect(within(refused.row() as HTMLElement).getByRole("button", { name: "Colar uma chave nova" })).toBeTruthy();
    cleanup();
    const { state, row } = await notifications({ link: linked() });
    expect(document.getElementById("notice-whatsapp-status")?.textContent).toContain("Ana");
    expect(document.getElementById("notice-whatsapp-pin-help")).not.toBeNull();
    await click(within(row() as HTMLElement).getByRole("button", { name: "Desvincular" }));
    await click(within(screen().getByRole("dialog")).getByRole("button", { name: "Desvincular" }));
    expect(calls(state, "surfaces.remove")).toEqual([["wa-link-1"]]);
    expect(state.whatsapp?.link).toBeNull();
  });

  test("an agent's own chat: its row under WhatsApp, Escolher picks who answers, then the same steps with its name", async () => {
    const alya = linked({ id: "wa-link-2", keyHint: "AAAA", agent: { id: ALYA_ID, name: "Alya", handle: "alya" } });
    const { state } = await notifications({ link: linked(), agentLinks: [alya] });
    const row = document
      .querySelector("#notice-whatsapp-wa-link-2-help, #notice-whatsapp-wa-link-2-status")
      ?.closest(".settings-row") as HTMLElement;
    expect(row.querySelector(".settings-row__label")?.textContent).toBe("Alya");
    expect(document.getElementById("notice-whatsapp-wa-link-2-status")?.textContent).toContain("Ana");
    const add = document.getElementById("notice-whatsapp-agents-help")?.closest(".settings-row") as HTMLElement;
    expect(add.querySelector(".settings-row__label")?.textContent).toBe("Adicionar um agente");
    await click(within(add).getByRole("button", { name: "Escolher" }));
    const picker = screen().getByRole("dialog");
    expect(picker.textContent).toContain("Quem responde no WhatsApp");
    // Alya has her chat already: only Argo is left to choose.
    expect([...picker.querySelectorAll(".apk-row")].map((b) => b.textContent)).toEqual([
      expect.stringContaining("Argo"),
    ]);
    await click(picker.querySelector(".apk-row") as HTMLElement);
    const dialog = screen().getByRole("dialog");
    expect(dialog.textContent).toContain("Fale com Argo no WhatsApp");
    expect(dialog.textContent).toContain("Dê o nome Argo");
    await act(async () =>
      fireEvent.change(within(dialog).getByLabelText("Chave de API"), {
        target: { value: "wa_agent_key_2222222222BBBB" },
      }),
    );
    await click(within(dialog).getByRole("button", { name: "Conectar" }));
    expect(calls(state, "surfaces.linkWhatsApp")).toEqual([
      [{ orgId: ORG_ID, apiKey: "wa_agent_key_2222222222BBBB", agentId: ARGO_ID }],
    ]);
    expect(state.whatsapp?.agentLinks?.map((l) => l.agent?.name)).toEqual(["Alya", "Argo"]);
  });

  test("five chats, as WhatsApp allows: Escolher off, and why", async () => {
    const chat = (n: number) =>
      linked({
        id: `wa-link-${n}`,
        agent: { id: `00000000-0000-4000-8000-00000000000${n}`, name: `A${n}`, handle: `a${n}` },
      });
    await notifications({ link: linked(), agentLinks: [chat(2), chat(3), chat(4), chat(5)] });
    const add = document.getElementById("notice-whatsapp-agents-help")?.closest(".settings-row") as HTMLElement;
    expect((within(add).getByRole("button", { name: "Escolher" }) as HTMLButtonElement).disabled).toBe(true);
    expect(document.getElementById("notice-whatsapp-agents-status")?.textContent).toBe(
      "O WhatsApp aceita 5 agentes. Desvincule um para adicionar outro.",
    );
  });
});
