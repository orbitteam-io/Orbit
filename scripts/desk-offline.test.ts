import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { Window } from "happy-dom";
import { organize } from "./desk-offline-request";
import { buildDiningHtml } from "./dining-offline";

test("three offline Orbis organize the input, never invent an owner", () => {
  const notes = "Reunião\nAção: validar\nDecisão: aprovado\nPendente: revisar";
  expect(organize(notes, "luna")).toStartWith("Briefing\n\nContexto");
  expect(organize(notes, "atlas")).toStartWith("Plano de ação\n\nAções\n☐ validar");
  expect(organize(notes, "nova")).toStartWith("Pauta de reunião\n\nPendências\n1. revisar");
});
test("compiled offline desk creates a genuine brief, simulates stop and revocation, and searches the dining inventory", async () => {
  const html = await buildDiningHtml(true);
  const js = html.match(/<script>([\s\S]+?)<\/script>/)?.[1];
  if (!js) throw new Error("No application");
  expect(html).toContain("script-src 'sha256-" + createHash("sha256").update(js).digest("base64") + "'");
  expect(html).toContain("connect-src 'none'");
  expect(html).not.toMatch(/<script[^>]+src=|url\(["']?\//i);
  const win = new Window({
    settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true, disableIframePageLoading: true },
  });
  const doc = win.document;
  let network = 0;
  Object.assign(win, {
    structuredClone,
    fetch: () => {
      network++;
      throw new Error("No network");
    },
  });
  try {
    doc.write(html.replace("<script>" + js + "</script>", ""));
    win.eval(js);
    const wait = async (label: string) => {
      for (let i = 0; i < 120; i++) {
        if (doc.querySelector("#orbit")?.textContent?.includes(label)) return;
        await Bun.sleep(18);
      }
      throw new Error("Missing " + label + " " + doc.querySelector("#orbit")?.textContent?.slice(0, 550));
    };
    const find = (label: string) =>
      Array.from(doc.querySelectorAll("button")).find(
        (b) =>
          b.textContent
            ?.replace(/^[\u25f7]/, "")
            .replace(/\s*\u2197$/, "")
            .trim() === label,
      );
    const press = async (label: string) => {
      const button = find(label);
      if (!button || button.disabled)
        throw new Error("No enabled " + label + " in " + doc.querySelector("#orbit")?.textContent?.slice(0, 460));
      button.click();
      await Bun.sleep(35);
    };
    await wait("Experimentar com anotações");
    await press("Orbit Lens");
    await wait("Sem IA ou conexão externa");
    await press("+ Texto");
    const clip = doc.querySelector("textarea");
    if (!clip) throw new Error("Missing text selection");
    const change = Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value")?.set;
    change?.call(clip, "Ação: preparar lançamento");
    clip.dispatchEvent(new win.Event("input", { bubbles: true }));
    await wait("Preparar tarefas com A");
    await press("Preparar tarefas com A");
    await wait("Briefing comum");
    expect(doc.querySelector("textarea")?.value).toBe("Ação: preparar lançamento");
    await press("Luna");
    await wait("Experimentar com anotações");
    await press("Modo escuro");
    await wait("Modo claro");
    await press("Experimentar com anotações");
    await press("Organizar ↑");
    await wait("Baixar ↓");
    expect(doc.querySelector(".orb-answer")?.textContent).toContain("Marina");
    await press("Trabalho em equipe");
    await press("Usar exemplo de lançamento");
    await press("Revisar tarefas →");
    expect(doc.querySelectorAll(".or-piece").length).toBe(3);
    await press("Iniciar tarefas");
    await wait("3 / 3 entregas prontas");
    await press("Reunir entregas prontas →");
    const docText = (doc.querySelector(".or-final textarea") as { value?: string } | null)?.value;
    for (const name of ["Luna", "Atlas", "Nova", "Marina"]) expect(docText).toContain(name);
    await press("Luna");
    await press("Trabalho em equipe");
    const history = doc.querySelector("select");
    if (!history) throw new Error("Missing history");
    history.selectedIndex = 1;
    history.dispatchEvent(new win.Event("change", { bubbles: true }));
    await wait("3 / 3 entregas prontas");
    await press("Luna");
    await press("Computer use");
    await wait("Permitir simulação");
    expect(find("Iniciar simulação")?.disabled).toBe(true);
    expect(find("Baixar .orbi ↓")?.disabled).toBe(false);
    await press("Permitir simulação");
    await press("Iniciar simulação");
    await Bun.sleep(120);
    await press("Parar");
    await wait("Interrompido");
    const frozen = doc.querySelector("pre")?.textContent;
    expect(frozen?.length).toBeGreaterThan(0);
    await Bun.sleep(120);
    expect(doc.querySelector("pre")?.textContent).toBe(frozen);
    await press("Iniciar simulação");
    await press("Desativar");
    expect(find("Iniciar simulação")?.disabled).toBe(true);
    expect(doc.querySelector("pre")?.textContent).toBe("");
    await press("Atlas");
    await wait("Plano de ação");
    expect(doc.querySelector(".orb-answer")?.textContent).toContain("cinco lojas");
    await press("Luna");
    await wait("Baixar ↓");
    await press("Testar reservas");
    await wait("Buscar mesas");
    await press("Buscar mesas ↑");
    await wait("Ver mapa");
    expect(network).toBe(0);
  } finally {
    await win.happyDOM.close();
  }
}, 30000);
