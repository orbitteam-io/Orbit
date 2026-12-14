/** Exercise the bundled component in a synthetic DOM with file and network transport disabled. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { Window } from "happy-dom";
import { offlineHtml } from "./build.mjs";

const html = await offlineHtml();
if (process.argv[2]) assert.equal(await readFile(process.argv[2], "utf8"), html);
const code = html.slice(html.indexOf("<script>") + 8, html.lastIndexOf("</script>"));
assert.ok(html.includes("'sha256-" + createHash("sha256").update(code).digest("base64") + "'"));
assert.match(html, /connect-src 'none'/);
assert.doesNotMatch(code, /\bfetch\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|sendBeacon/);
assert.doesNotMatch(html, /<(?:script|link|img|iframe)\b[^>]*\s(?:src|href)\s*=/i);
const w = new Window({
  settings: {
    enableJavaScriptEvaluation: true,
    suppressInsecureJavaScriptEnvironmentWarning: true,
    disableJavaScriptFileLoading: true,
    disableIframePageLoading: true,
    enableCSSFileLoading: false,
    enableImageFileLoading: false,
  },
});
let calls = 0;
w.fetch = async () => {
  calls++;
  throw new Error("Network disabled");
};
const d = w.document;
const content = () => d.getElementById("app")?.textContent ?? "";
async function waitFor(fn) {
  for (let n = 0; n < 150; n++) {
    const value = fn();
    if (value) return value;
    await delay(10);
  }
  throw new Error("Missing element. Displayed text: " + content().slice(0, 580));
}
const button = (label) => [...d.querySelectorAll("button")].find((x) => x.textContent.includes(label));
async function click(label) {
  const b = await waitFor(() => button(label));
  assert.equal(b.disabled, false, label);
  b.click();
  await delay(20);
}
async function choose(scenario) {
  await click("Compras");
  const control = [...d.querySelectorAll("select")].find((x) =>
    [...x.options].some((option) => option.value === scenario),
  );
  assert.ok(control);
  control.value = scenario;
  control.dispatchEvent(new w.Event("change", { bubbles: true }));
  await delay(20);
  await click("Comparar ofertas");
  await click("Conferir");
}
async function confirm() {
  const btn = await waitFor(() => button("Confirmar simula"));
  assert.equal(btn.disabled, true);
  d.querySelector("input[type=checkbox]").click();
  await delay(20);
  await click("Confirmar simula");
}
try {
  d.write(html);
  await waitFor(() => button("Comparar ofertas"));
  assert.ok(content().includes("Simulação offline"));
  await click("Comparar ofertas");
  await waitFor(() => content().includes("Vista / Queen"));
  await click("Nova busca");
  await click("Voos");
  await click("Comparar ofertas");
  await waitFor(() => content().includes("OS120"));
  await click("Nova busca");
  await choose("price");
  await confirm();
  await waitFor(() => content().includes("Nova oferta"));
  await confirm();
  await waitFor(() => content().includes("SIM-"));
  await click("Cancelar pedido de teste");
  await click("Confirmar cancelamento");
  assert.ok(content().includes("estorno pendente"));
  await click("Simular estorno");
  await click("Confirmar estorno");
  assert.ok(content().includes("SIM-REF-"));
  for (const scenario of ["timeout", "declined"]) {
    await click("Recomeçar");
    await waitFor(() => button("Comparar ofertas"));
    assert.ok(!content().includes("SIM-"));
    await choose(scenario);
    await confirm();
    await waitFor(() => content().includes("Aguardando verificação"));
    assert.ok(!button("Comparar ofertas"));
    await click("Consultar pedido original");
    if (scenario === "timeout") assert.ok(content().includes("SIM-"));
    else assert.ok(content().includes("recusou o pedido original") && !content().includes("SIM-"));
  }
  assert.equal(calls, 0);
  console.log(
    "OK offline · 3 categories, repricing, new approval, cancellation, refund, reset, uncertain success/rejection and 0 network requests",
  );
} finally {
  await w.happyDOM.close();
}
