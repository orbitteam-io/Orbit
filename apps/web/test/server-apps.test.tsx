import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import type { ServerAppsView } from "@cyryx-orbit/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, type FakeState, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const REDIRECT = "https://orbit.example.com/api/app/connectors/oauth/callback";
const view = (apps: Partial<Record<string, ServerAppsView["apps"][number]>> = {}): ServerAppsView => ({
  redirectUri: REDIRECT,
  readable: true,
  apps: ["x", "tiktok", "threads", "meta-ads", "github", "gitlab", "bitbucket", "linear", "sentry"].map(
    (id) => apps[id] ?? { id, source: null, hint: null },
  ),
});

const go = async (patch: Partial<FakeState> = {}) => {
  const state = seedState(patch);
  const r = await renderApp(`/org/${ORG_ID}/settings/connectors`, { api: createFakeApi(state) });
  await settle(8);
  return { ...r, state };
};
const TITLE = "Logins que este servidor oferece";
const card = () => screen().getByRole("region", { name: TITLE });
const rowOf = (name: string) => {
  const row = [...card().querySelectorAll(".srv-apps__row")].find(
    (r) => r.querySelector(".list-title > span")?.textContent === name,
  );
  if (!row) throw new Error(`no row for ${name}`);
  return row as HTMLElement;
};
const click = async (el: Element, rounds = 4) => {
  await act(async () => fireEvent.click(el));
  await settle(rounds);
};
const type = (el: Element, value: string) => act(async () => fireEvent.change(el, { target: { value } }));
const calls = (state: FakeState, method: string) => state.calls.filter((c) => c.method === method).map((c) => c.args);

describe("the server's own apps in Configurações › Conectores (ADR 0271)", () => {
  test("nobody but the server's owner sees them", async () => {
    await go();
    expect(screen().queryByRole("region", { name: TITLE })).toBeNull();
  });

  test("off: a guide that opens the vendor's page, gives the callback and takes the two values; saved, it is on", async () => {
    const { state } = await go({ serverApps: view() });
    expect(rowOf("X").querySelector(".ac-chip")?.textContent).toBe("Desligado");
    await click(within(rowOf("X")).getByRole("button", { name: "Ligar" }));
    const dialog = screen().getByRole("dialog", { name: "Ligar o X" });
    expect(within(dialog).getByRole("link", { name: "Abrir o X" }).getAttribute("href")).toBe("https://console.x.com");
    expect(dialog.textContent).toContain(REDIRECT);
    const save = () => within(dialog).getByRole("button", { name: "Ligar" });
    expect(save().hasAttribute("disabled")).toBe(true);
    await type(within(dialog).getByLabelText("Client ID"), "  x-client-AbCd ");
    const secret = within(dialog).getByLabelText("Client secret") as HTMLInputElement;
    expect(secret.type).toBe("password");
    await type(secret, "x_secret_value");
    await click(save(), 6);
    expect(calls(state, "system.saveServerApp")).toEqual([
      ["x", { clientId: "x-client-AbCd", clientSecret: "x_secret_value" }],
    ]);
    expect(screen().queryByRole("dialog", { name: "Ligar o X" })).toBeNull();
    expect(rowOf("X").querySelector(".ac-chip")?.textContent).toBe("Ligado");
    expect(rowOf("X").textContent).toContain("O Client ID termina em AbCd");
    // The secret is never on the page.
    expect(document.body.innerHTML).not.toContain("x_secret_value");
  });

  test("GitHub's form opens filled in, and Meta Ads also asks for its configuration", async () => {
    await go({ serverApps: view() });
    await click(within(rowOf("GitHub")).getByRole("button", { name: "Ligar" }));
    const github = screen().getByRole("dialog", { name: "Ligar o GitHub" });
    const href = new URL(within(github).getByRole("link", { name: "Abrir o GitHub" }).getAttribute("href") ?? "");
    expect(href.searchParams.get("oauth_application[callback_url]")).toBe(REDIRECT);
    expect(href.searchParams.get("oauth_application[url]")).toBe("https://orbit.example.com");
    expect(within(github).queryByLabelText("ID da configuração")).toBeNull();
    await click(within(github).getByRole("button", { name: "Cancelar" }));
    await click(within(rowOf("Meta Ads")).getByRole("button", { name: "Ligar" }));
    const meta = screen().getByRole("dialog", { name: "Ligar o Meta Ads" });
    await type(within(meta).getByLabelText("App ID"), "123456");
    await type(within(meta).getByLabelText("App secret"), "meta_secret");
    expect(within(meta).getByRole("button", { name: "Ligar" }).hasAttribute("disabled")).toBe(true);
    await type(within(meta).getByLabelText("ID da configuração"), "987");
    expect(within(meta).getByRole("button", { name: "Ligar" }).hasAttribute("disabled")).toBe(false);
  });

  test("on from Settings: replaced or turned off here; from the environment: read-only", async () => {
    const { state } = await go({
      serverApps: view({
        x: { id: "x", source: "settings", hint: "AbCd" },
        tiktok: { id: "tiktok", source: "env", hint: "WxYz" },
      }),
    });
    expect(rowOf("TikTok").textContent).toContain("Definido no ambiente do servidor.");
    expect(within(rowOf("TikTok")).queryByRole("button")).toBeNull();
    expect(within(rowOf("X")).getByRole("button", { name: "Trocar" })).toBeTruthy();
    await click(within(rowOf("X")).getByRole("button", { name: "Desligar" }));
    const confirm = screen().getByRole("dialog", { name: "Desligar o X?" });
    await click(within(confirm).getByRole("button", { name: "Desligar" }), 6);
    expect(calls(state, "system.removeServerApp")).toEqual([["x"]]);
    expect(rowOf("X").querySelector(".ac-chip")?.textContent).toBe("Desligado");
  });
});
