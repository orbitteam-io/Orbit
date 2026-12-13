import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import { draftKeyOf } from "@cyryx-orbit/client/lib/composer-drafts";
import { clearDraft } from "@cyryx-orbit/client/lib/drafts";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { readSkillFile } from "@/components/skills/skill-file";
import { writeComposerDraft } from "@/hooks/useComposerDraft";
import { ALYA_ID, ARGO_ID, createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle, showIn } from "./render";

afterEach(() => {
  cleanup();
  for (const id of [ALYA_ID, ARGO_ID]) clearDraft(`agent:${id}`);
});

const click = (element: Element) => act(async () => fireEvent.click(element));
const change = (element: Element, value: string) => act(async () => fireEvent.change(element, { target: { value } }));
const button = (name: string) => screen().getByRole("button", { name });
const description = 'Conferir pedidos de "teste"';
const body = "Peça aprovação antes de enviar.\n\n1. Abra o painel.\n2. Confira o valor.";
const markdown = [
  "---",
  "name: lesson-pedidos",
  `description: ${JSON.stringify(description)}`,
  "---",
  "",
  body,
  "",
].join("\n");
const file = (text: string) => new File([text], "SKILL.md", { type: "text/markdown" });
const upload = async (text: string) => {
  await act(async () => {
    fireEvent.change(screen().getByLabelText("Importar SKILL.md"), { target: { files: [file(text)] } });
  });
  await settle(5);
};

describe("Chrome teaching", () => {
  test("reads the extension format with BOM and CRLF, preserving quotes, safety and steps", async () => {
    expect(await readSkillFile(file(`\uFEFF${markdown.replaceAll("\n", "\r\n")}`))).toMatchObject({
      name: "lesson-pedidos",
      title: description,
      description,
      body,
    });
  });

  test("rejects oversized, malformed or incomplete files and never drops extra front matter", async () => {
    expect(await readSkillFile(file("No header"))).toBe("invalid");
    expect(await readSkillFile(file(markdown.replace("lesson-pedidos", "../other")))).toBe("invalid");
    expect(await readSkillFile(file(markdown.replace(body, " ")))).toBe("invalid");
    expect(await readSkillFile(file(markdown.replace("description:", "license: MIT\ndescription:")))).toBe("metadata");
    expect(await readSkillFile(file(markdown + "a".repeat(200_001)))).toBe("large");
    expect(
      await readSkillFile({
        name: "SKILL.md",
        size: 1_000_001,
        text: async () => {
          throw new Error();
        },
      }),
    ).toBe("large");
  });

  test("local editable review, no AI call, no assignment or save until explicitly confirmed", async () => {
    const state = seedState();
    const { router } = await renderApp(`/org/${ORG_ID}/skills`, { api: createFakeApi(state) });
    await settle(8);
    await click(button("Ensinar algo novo"));
    await upload("just text");
    expect(screen().getByRole("alert").textContent).toContain("SKILL.md");
    await upload(markdown);
    const dialog = within(screen().getByRole("dialog", { name: "Ensinar algo novo" }));
    expect((dialog.getByRole("textbox", { name: "Nome" }) as HTMLInputElement).value).toBe(description);
    const steps = dialog.getByRole("textbox", { name: /Instruções/ }) as HTMLTextAreaElement;
    expect(steps.value).toBe(body);
    await change(steps, " ");
    expect((button("Salvar") as HTMLButtonElement).disabled).toBe(true);
    await change(steps, "1. Confira o total.");
    expect(state.calls.filter((call) => call.method.startsWith("skills."))).toHaveLength(0);
    await click(button("Salvar"));
    await settle(8);
    expect(state.calls.find((call) => call.method === "skills.saveDraft")?.args[1]).toMatchObject({
      name: "lesson-pedidos",
      description,
      body: "1. Confira o total.",
      agentIds: [],
      personal: true,
    });
    expect(state.calls.some((call) => call.method === "skills.draft")).toBe(false);
    expect(router.state.location.pathname).toMatch(/\/skills\/.+/);
    expect(Boolean(screen().queryByRole("button", { name: "Testar skill" }))).toBe(false);
  });

  test("an imported lesson can be taught to the selected Orbi and rehearsed from its saved page", async () => {
    const state = seedState();
    const { router } = await renderApp(`/org/${ORG_ID}/skills?for=${ALYA_ID}`, { api: createFakeApi(state) });
    await settle(8);
    await click(button("Ensinar algo novo"));
    await upload(markdown);
    await click(button("Salvar e ensinar"));
    await settle(8);
    expect(state.calls.find((call) => call.method === "skills.saveDraft")?.args[1]).toMatchObject({
      name: "lesson-pedidos",
      agentIds: [ALYA_ID],
      body,
      personal: true,
    });
    await click(button("Testar skill"));
    const request = screen().getByRole("textbox", { name: "Rascunho da simulação" }) as HTMLTextAreaElement;
    expect(request.value).toContain("lesson-pedidos");
    expect(Boolean(screen().queryByRole("button", { name: "Copiar link do teste" }))).toBe(false);
    await click(button("Cancelar"));
    expect(router.state.location.pathname).toMatch(/\/skills\/.+/);
    expect(state.calls.some((call) => call.method === "dms.open")).toBe(false);
  });
});

describe("Try an installed skill", () => {
  test("the selected Orbi gets an editable request in the existing chat, nothing is sent", async () => {
    const state = seedState();
    const api = createFakeApi(state);
    const [skill] = await api.skills.list(ORG_ID);
    if (!skill) throw new Error("No skills");
    await api.skills.setForAgent(ORG_ID, ARGO_ID, [{ skillId: skill.id, enabled: true }]);
    await api.dms.open(ORG_ID, { agentId: ARGO_ID });
    const { router, sockets } = await renderApp(`/org/${ORG_ID}/skills/${skill.id}`, { api });
    await settle(8);
    await act(async () => sockets.last().open());
    await click(button("Testar skill"));
    const choice = screen().getByRole("combobox", { name: "Testar com" });
    choice.focus();
    await act(async () => fireEvent.keyDown(choice, { key: "Enter" }));
    await click(screen().getByRole("option", { name: "Argo" }));
    await settle(3);
    const request = screen().getByRole("textbox", { name: "Rascunho da simulação" }) as HTMLTextAreaElement;
    expect(request.value).toContain(skill.name);
    const edited = `${request.value} Use o exemplo 128.`;
    await change(request, edited);
    await click(button("Abrir rascunho"));
    await settle(8);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/${ARGO_ID}`);
    const composer = screen().getByRole("combobox", { name: "Mensagem para Argo" }) as HTMLTextAreaElement;
    expect(composer.value).toBe(edited);
    expect(JSON.stringify(sockets.last().sent)).not.toContain("exemplo 128");
    expect(JSON.stringify(state.calls)).not.toContain("exemplo 128");
  });

  test("a previous chat draft is preserved instead of silently overwritten", async () => {
    const state = seedState();
    const api = createFakeApi(state);
    const [skill] = await api.skills.list(ORG_ID);
    if (!skill || !state.me) throw new Error("Missing fixture");
    const { channelId } = await api.dms.open(ORG_ID, { agentId: ALYA_ID });
    const { services } = await renderApp(`/org/${ORG_ID}/skills/${skill.id}`, { api });
    await settle(8);
    await showIn(services, "en");
    writeComposerDraft(state.me.user.id, draftKeyOf(channelId), "Keep this");
    await click(button("Test skill"));
    await click(button("View existing draft"));
    await settle(8);
    expect((document.querySelector(".ac-composer textarea") as HTMLTextAreaElement).value).toBe("Keep this");
  });

  test("an assigned Orbi who does not answer this member is not available", async () => {
    const state = seedState();
    const alya = state.agents.find((a) => a.id === ALYA_ID);
    if (!alya) throw new Error("No agent");
    alya.audience = { mode: "owner", userIds: [] };
    alya.ownerUserId = "another-member";
    const api = createFakeApi(state);
    const [skill] = await api.skills.list(ORG_ID);
    if (!skill) throw new Error("No skills");
    await renderApp(`/org/${ORG_ID}/skills/${skill.id}#test-skill`, { api });
    await settle(8);
    expect(document.querySelector(".sk-one h1")?.textContent).toBe(skill.name);
    expect(Boolean(screen().queryByRole("button", { name: "Testar skill" }))).toBe(false);
    expect(Boolean(document.querySelector("#sk-test-draft"))).toBe(false);
  });
});

describe("Internal skill links", () => {
  test("copies only the team skill path and fixed marker, then previews locally without starting a chat", async () => {
    const state = seedState();
    const api = createFakeApi(state);
    const [skill] = await api.skills.list(ORG_ID);
    if (!skill) throw new Error("No skills");
    const path = `/org/${ORG_ID}/skills/${skill.id}`;
    const { services } = await renderApp(path, { api });
    await settle(8);
    await showIn(services, "en");
    await click(button("Test skill"));
    const request = screen().getByRole("textbox", { name: "Simulation draft" });
    await change(request, "Never share this private edit");
    let copied = "";
    const clipboard = navigator.clipboard;
    try {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            copied = text;
          },
        },
      });
      await click(button("Copy test link"));
    } finally {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
    }
    expect(copied).toBe(`${window.location.origin}${path}#test-skill`);
    cleanup();
    const { router } = await renderApp(copied.slice(window.location.origin.length), { api });
    await settle(8);
    const preview = screen().getByRole("textbox", { name: "Rascunho da simulação" }) as HTMLTextAreaElement;
    expect(preview.value).toContain(skill.name);
    expect(preview.value).not.toContain("private edit");
    await change(preview, "x".repeat(1001));
    expect((button("Abrir rascunho") as HTMLButtonElement).disabled).toBe(true);
    await change(preview, "x".repeat(1000));
    expect((button("Abrir rascunho") as HTMLButtonElement).disabled).toBe(false);
    await click(button("Cancelar"));
    await settle(5);
    expect(router.state.location.href).toBe(path);
    expect(Boolean(document.querySelector("#sk-test-draft"))).toBe(false);
    expect(state.calls.some((call) => call.method === "dms.open")).toBe(false);
  });

  test("a link opens the existing chat draft unchanged even when the preview is edited", async () => {
    const state = seedState();
    const api = createFakeApi(state);
    const [skill] = await api.skills.list(ORG_ID);
    if (!skill || !state.me) throw new Error("Missing fixture");
    const { channelId } = await api.dms.open(ORG_ID, { agentId: ALYA_ID });
    writeComposerDraft(state.me.user.id, draftKeyOf(channelId), "Texto anterior");
    await renderApp(`/org/${ORG_ID}/skills/${skill.id}#test-skill`, { api, reload: true });
    await settle(8);
    await change(screen().getByRole("textbox", { name: "Rascunho da simulação" }), "Texto novo");
    await click(button("Ver rascunho anterior"));
    await settle(8);
    expect((document.querySelector(".ac-composer textarea") as HTMLTextAreaElement).value).toBe("Texto anterior");
  });

  test("a modified fragment cannot prefill an arbitrary prompt", async () => {
    const state = seedState();
    const api = createFakeApi(state);
    const [skill] = await api.skills.list(ORG_ID);
    if (!skill) throw new Error("No skills");
    await renderApp(`/org/${ORG_ID}/skills/${skill.id}#test-skill?text=external`, { api });
    await settle(8);
    expect(Boolean(document.querySelector("#sk-test-draft"))).toBe(false);
    await click(button("Testar skill"));
    const request = screen().getByRole("textbox", { name: "Rascunho da simulação" }) as HTMLTextAreaElement;
    expect(request.value).not.toContain("external");
  });
});
