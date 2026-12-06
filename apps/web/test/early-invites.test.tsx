import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { ApiError } from "@cyryx-orbit/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const press = async (k: string, el = document.activeElement ?? document.body) => {
  await act(async () => {
    fireEvent.keyDown(el, { key: k });
    fireEvent.keyUp(el, { key: k });
  });
  await settle(4);
};
const openMenu = async () => {
  const account = screen().getByRole("button", { name: /^Conta: / });
  account.focus();
  await press("Enter", account);
  return screen().getAllByRole("menu")[0] as HTMLElement;
};
const names = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((el) => el.getAttribute("aria-label") ?? el.textContent);

describe("Convidar pessoas", () => {
  test("not in the menu on a server that gives no invitations", async () => {
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(seedState()) });
    await settle(6);
    expect(names(await openMenu())).not.toContain("Convidar pessoas");
  });

  test("opens from the menu, sends one and lists it", async () => {
    const state = seedState({ authConfig: { memberInvites: 5 } });
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}?account=invites`, { api: createFakeApi(state) });
    await settle(8);
    const dialog = screen().getByRole("dialog", { name: "Convide pessoas para o Orbit" });
    expect(dialog.textContent).toContain("Você tem 5 de 5 convites.");
    const input = within(dialog).getByLabelText("Endereço de e-mail") as HTMLInputElement;
    await act(async () => {
      fireEvent.change(input, { target: { value: "bo@example.com" } });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Enviar convite" }));
    });
    await settle(8);
    expect(state.calls.filter((c) => c.method === "account.sendInvite").map((c) => c.args)).toEqual([
      ["bo@example.com"],
    ]);
    const after = screen().getByRole("dialog", { name: "Convide pessoas para o Orbit" });
    expect(after.textContent).toContain("Convite enviado para bo@example.com.");
    expect(after.textContent).toContain("Você tem 4 de 5 convites.");
    expect(within(after).getByRole("list").textContent).toContain("bo@example.com");
  });

  test("closed until the workspace's plan is active: one sentence, no field", async () => {
    const state = seedState({
      authConfig: { memberInvites: 5 },
      earlyInvites: { closed: "not_eligible", quota: 5, left: 5, days: 14, invites: [] },
    });
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}?account=invites`, { api: createFakeApi(state) });
    await settle(8);
    const dialog = screen().getByRole("dialog", { name: "Convide pessoas para o Orbit" });
    expect(dialog.textContent).toContain("Seus convites são liberados quando o plano do seu workspace estiver ativo.");
    expect(within(dialog).queryByRole("textbox")).toBeNull();
  });

  test("a refusal reads in words under the field", async () => {
    const state = seedState({
      authConfig: { memberInvites: 5 },
      sendInviteError: new ApiError(400, "invites.own_email", "That's your own address"),
    });
    await renderApp(`/org/${ORG_ID}/c/${ENG_ID}?account=invites`, { api: createFakeApi(state) });
    await settle(8);
    const dialog = screen().getByRole("dialog", { name: "Convide pessoas para o Orbit" });
    await act(async () => {
      fireEvent.change(within(dialog).getByLabelText("Endereço de e-mail"), { target: { value: "me@example.com" } });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: "Enviar convite" }));
    });
    await settle(8);
    expect(screen().getByRole("dialog").textContent).toContain("Esse é o seu próprio endereço. Convide outra pessoa.");
  });
});
