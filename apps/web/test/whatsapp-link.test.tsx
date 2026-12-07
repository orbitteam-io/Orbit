import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { ApiError, type WhatsAppLink } from "@cyryx-orbit/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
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
});
