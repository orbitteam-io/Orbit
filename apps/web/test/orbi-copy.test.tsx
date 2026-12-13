import { afterEach, describe, expect, mock, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { COPY_LIMITS, copyFieldError, copyLabels } from "@/pages/agent/orbi-copy";
import { ALYA_ID, createFakeApi, meWithRole, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle, showIn } from "./render";

afterEach(cleanup);

const url = "https://orbit.example/copy#one-time";
const expiresAt = "2027-01-16T16:30:00Z";
const openPage = async (state = seedState(), active = false) => {
  const api = createFakeApi(state);
  const get = mock(async () => ({ published: active, expiresAt: active ? expiresAt : null }));
  const publish = mock(async () => {
    active = true;
    return { url, expiresAt };
  });
  const revoke = mock(async () => {
    active = false;
    return { revoked: true };
  });
  Object.assign(api, { orbiCopies: { get, publish, revoke } });
  const { services } = await renderApp(`/org/${ORG_ID}/agents/${ALYA_ID}?tab=instructions`, { api });
  await settle(6);
  return { get, publish, revoke, services };
};
const dialog = () => within(screen().getByRole("dialog"));
const click = async (element: HTMLElement) => {
  await act(async () => fireEvent.click(element));
  await settle(2);
};
const button = (name: string) => dialog().getByRole("button", { name });
const open = () => click(screen().getByRole("button", { name: "Gerenciar link" }));
const type = async (name: string, value: string) =>
  act(async () => fireEvent.change(dialog().getByRole("textbox", { name }), { target: { value } }));

describe("Orbi copy", () => {
  test("checking a link is opt-in, loading saved text scrubs it, publishing sends only explicitly reviewed fields", async () => {
    const state = seedState();
    const agent = state.agents.find((a) => a.id === ALYA_ID);
    if (!agent) throw new Error("Missing fixture");
    const original = "Confirme os preços. senha=private123";
    agent.instructions = original;
    const { get, publish } = await openPage(state);
    expect(get).not.toHaveBeenCalled();
    await open();
    expect(get).toHaveBeenCalledWith(ORG_ID, ALYA_ID);
    const text = dialog().getByRole("textbox", { name: "Instruções da cópia" }) as HTMLTextAreaElement;
    expect(text.value).toBe("");
    expect(button("Criar link").hasAttribute("disabled")).toBe(true);
    await click(button("Usar instruções salvas"));
    expect(text.value).toContain("[redacted]");
    expect(text.value).not.toContain("private123");
    await type("Nome da cópia", "Assistente");
    await type("Função (opcional)", "Vendas");
    await type("Instruções da cópia", "Leia vendas@empresa.com");
    expect(dialog().getByRole("checkbox").hasAttribute("disabled")).toBe(true);
    await type("Instruções da cópia", "Compare preços.");
    await click(dialog().getByRole("checkbox"));
    expect(button("Criar link").hasAttribute("disabled")).toBe(false);
    await type("Função (opcional)", " ");
    expect(dialog().getByRole("checkbox").getAttribute("aria-checked")).toBe("false");
    expect(button("Criar link").hasAttribute("disabled")).toBe(true);
    await click(dialog().getByRole("checkbox"));
    await click(button("Criar link"));
    expect(publish).toHaveBeenCalledWith(ORG_ID, ALYA_ID, {
      name: "Assistente",
      role: "",
      instructions: "Compare preços.",
      reviewed: true,
    });
    expect(agent.instructions).toBe(original);
    expect(dialog().getByDisplayValue(url)).toBeTruthy();
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = mock(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      await click(button("Copiar link"));
      expect(writeText).toHaveBeenCalledWith(url);
      expect(button("Link copiado")).toBeTruthy();
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
    await click(dialog().getByText("Fechar"));
    await open();
    expect(get).toHaveBeenCalledTimes(2);
    expect(dialog().queryByDisplayValue(url)).toBeNull();
    expect(button("Substituir link")).toBeTruthy();
  });

  test("an agent manager without workspace administration cannot publish", async () => {
    const state = seedState();
    meWithRole(state, ["manage_agents"]);
    const { get } = await openPage(state);
    expect(screen().queryByText("Compartilhar uma cópia")).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });

  test("an active link has explicit cancel and revoke paths, including in English", async () => {
    const { services, revoke } = await openPage(seedState(), true);
    await showIn(services, "en");
    await click(screen().getByRole("button", { name: "Manage link" }));
    await click(button("Revoke link"));
    expect(dialog().getByText(/Existing copies/)).toBeTruthy();
    await click(button("Keep link"));
    expect(revoke).not.toHaveBeenCalled();
    await click(button("Revoke link"));
    await click(button("Revoke link"));
    expect(revoke).toHaveBeenCalledWith(ORG_ID, ALYA_ID);
    expect(dialog().getByText("Link revoked")).toBeTruthy();
  });

  test("an unavailable status never offers an unsafe blind replacement", async () => {
    const { get, publish } = await openPage();
    get.mockRejectedValueOnce(new Error("service unreachable"));
    await open();
    expect(dialog().getByRole("alert")).toBeTruthy();
    expect(dialog().queryByText("Criar link")).toBeNull();
    await click(button("Verificar de novo"));
    expect(get).toHaveBeenCalledTimes(2);
    expect(button("Criar link")).toBeTruthy();
    expect(publish).not.toHaveBeenCalled();
  });

  test("a lost publication response triggers a fresh check and a new review before replacing any link", async () => {
    const { get, publish } = await openPage();
    await open();
    const draft = "Gere um resumo semanal.";
    await type("Instruções da cópia", draft);
    await click(dialog().getByRole("checkbox"));
    publish.mockRejectedValueOnce(new Error("server diagnostic with private data"));
    await click(button("Criar link"));
    expect(dialog().getByRole("alert").textContent).not.toContain("server diagnostic");
    expect(dialog().queryByText("Criar link")).toBeNull();
    get.mockResolvedValueOnce({ published: true, expiresAt });
    await click(button("Verificar de novo"));
    expect(dialog().getByDisplayValue(draft)).toBeTruthy();
    expect(button("Substituir link").hasAttribute("disabled")).toBe(true);
    await click(dialog().getByRole("checkbox"));
    await click(button("Substituir link"));
    expect(publish).toHaveBeenCalledTimes(2);
    expect(dialog().getByDisplayValue(url)).toBeTruthy();
    await click(button("Revogar link"));
    await click(button("Manter link"));
    expect(dialog().getByDisplayValue(url)).toBeTruthy();
  });

  test("each field rejects sensitive values and excessive length before publishing", () => {
    const labels = copyLabels("en");
    for (const field of ["name", "role", "instructions"] as const) {
      for (const value of [
        "www.example.org",
        "HTTP://internal",
        "x@y.com",
        "@intranet",
        "Bearer abc",
        "access_token=abc",
        "key=abcd",
        "zero\u200bwidth",
      ]) {
        expect(copyFieldError(field, value, labels)).toBeTruthy();
      }
      expect(copyFieldError(field, "a".repeat(COPY_LIMITS[field]), labels)).toBeUndefined();
      expect(copyFieldError(field, "a".repeat(COPY_LIMITS[field] + 1), labels)).toBeTruthy();
      expect(!!copyFieldError(field, "a\nb", labels)).toBe(field !== "instructions");
    }
  });
});
