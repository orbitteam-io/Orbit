import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { Window } from "happy-dom";
import { buildDiningHtml } from "./dining-offline";
import { createHash as localHash } from "./dining-offline-crypto";

test("the standalone dining artifact uses the actual flow without local server or external requests", async () => {
  const html = await buildDiningHtml();
  const js = html.match(/<script>([\s\S]+?)<\/script>/)?.[1];
  if (!js) throw new Error("Missing entry point");
  expect(html).toContain("connect-src 'none'");
  expect(html).toContain("script-src 'sha256-" + createHash("sha256").update(js).digest("base64") + "'");
  expect(html).not.toMatch(/<(?:script|link) [^>]*(?:src|href)="(?:\/|https?:)/i);
  const sample = "Aniversário · São Francisco";
  expect(localHash("sha256").update(sample).digest("hex")).toBe(createHash("sha256").update(sample).digest("hex"));
  const win = new Window({
    settings: { disableJavaScriptFileLoading: true, disableCSSFileLoading: true, disableIframePageLoading: true },
  });
  const doc = win.document;
  let requests = 0;
  Object.assign(win, {
    structuredClone,
    fetch: () => {
      requests++;
      throw new Error("network access");
    },
  });
  try {
    doc.write(html.replace("<script>" + js + "</script>", ""));
    win.eval(js);
    const wait = async (text: string) => {
      for (let i = 0; i < 120; i++) {
        if (doc.body.textContent?.includes(text)) return;
        await Bun.sleep(15);
      }
      throw new Error("Not found " + text + " in " + doc.body.textContent?.slice(0, 950));
    };
    const button = (name: string) => {
      const el = Array.from(doc.querySelectorAll("button")).find(
        (b) => (b.getAttribute("aria-label") ?? b.textContent)?.trim() === name,
      );
      if (!el) throw new Error("Missing button " + name + " in " + doc.body.textContent?.slice(0, 950));
      return el;
    };
    const press = async (name: string) => {
      button(name).click();
      await Bun.sleep(24);
    };
    await wait("Consultar horários");
    expect(doc.body.textContent).toContain("Simulação offline");
    await press("Modo claro");
    await wait("Modo escuro");
    const loss = Array.from(doc.querySelectorAll("label"))
      .find((l) => l.textContent?.includes("Testar perda de resposta"))
      ?.querySelector("input");
    if (!loss) throw new Error("Missing interruption simulation");
    loss.click();
    await Bun.sleep(24);
    await press("Consultar horários");
    await wait("Ver mapa");
    await press("Ver mapa");
    await press("Ver lista");
    await press("Luna Harbor 19:00");
    await wait("Reservar mesa de teste");
    await press("Sessão B");
    await wait("Consultar horários");
    await press("Consultar horários");
    await wait("Ver mapa");
    expect(doc.querySelector("[aria-label^='Luna Harbor 19:00']")).toBeNull();
    await press("Sessão A");
    await wait("Reservar mesa de teste");
    await press("Reservar mesa de teste");
    await wait("Verificar pedido original");
    await press("Verificar pedido original");
    await wait("Confirmada no simulador");
    expect(button("Baixar evento de teste (.ics)")).toBeDefined();
    await press("Adicionar à agenda local (90 min)");
    await wait("Eventos de 90 minutos");
    await press("Revisar cancelamento");
    await wait("Confirmar cancelamento");
    await press("Confirmar cancelamento");
    await wait("Cancelada no simulador");
    await press("Remover evento de teste privado");
    await wait("Nenhum evento nesta sessão");
    await press("Reiniciar simulação");
    await press("Apagar testes");
    await wait("Consultar horários");
    expect(doc.body.textContent).not.toContain("SIM-");
    expect(requests).toBe(0);
  } finally {
    await win.happyDOM.close();
  }
}, 30000);
