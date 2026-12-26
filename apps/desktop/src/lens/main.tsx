import { LensPanel } from "@cyryx-orbit/ui/lens";
import "@cyryx-orbit/ui/lens.css";
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { pickFrame } from "./capture";
import "./native.css";

type Scope = { server: string; org: string; account: string; workspace: string };
type Context = { selected: Scope | null; shortcut: string; conflict: boolean; direct: boolean };
type Region = string | { png: string; source?: string };
const locale = navigator.language;
const pt = locale.startsWith("pt");
const transcribe = (language: string, audio: string) => invoke<string>("lens_transcribe", { language, audio });
const close = () => void invoke("lens_close");
document.documentElement.lang = locale;
function NativeLens() {
  const [context, setContext] = useState<Context>();
  const [shortcut, setShortcut] = useState("");
  const [conflict, setConflict] = useState(false);
  const [changing, setChanging] = useState(false);
  useEffect(() => {
    let alive = true;
    let reading = false;
    let prior = "";
    async function sync() {
      if (reading) return;
      reading = true;
      try {
        const next = await invoke<Context>("lens_context");
        if (!alive) return;
        const key = JSON.stringify(next.selected);
        // Always destroy a stale draft. Require a fresh invocation in the new workspace.
        if (prior && key !== prior) {
          setContext(undefined);
          close();
          return;
        }
        if (!prior) {
          setContext(next);
          setConflict(next.conflict);
          prior = key;
        }
        // The main window may have received a native confirmation since the last poll.
        if (!next.conflict) {
          setShortcut(next.shortcut);
        }
      } catch {
        if (alive) {
          setContext(undefined);
          close();
        }
      } finally {
        reading = false;
      }
    }
    void sync();
    const timer = setInterval(sync, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  useEffect(() => {
    if (!context?.direct || !context.selected) return;
    const root = document.getElementById("lens");
    if (!root) return;
    let last = "";
    const observer = new ResizeObserver(() => {
      const point = root.querySelector("[data-point]");
      const height = point
        ? Math.max(112, Math.min(660, Math.ceil(document.body.getBoundingClientRect().height) + 2))
        : 580;
      const width = point ? 360 : 460;
      const size = `${width}:${height}`;
      if (size === last) return;
      last = size;
      void invoke("lens_fit", { height, width }).catch(() => {
        last = "";
      });
    });
    observer.observe(root);
    return () => observer.disconnect();
  }, [context]);
  const current = context?.selected;
  if (!context) return null;
  const t = (en: string, br: string) => (pt ? br : en);
  return (
    <LensPanel
      locale={locale}
      onClose={close}
      connection={{
        preferenceScope: current ? [current.server, current.org, current.account] : undefined,
        origin: current
          ? [current.workspace, current.account, current.server].join(" · ")
          : t("Open an Orbit workspace to ask an Orbi.", "Abra um workspace do Orbit para perguntar ao Orbi."),
        capture: typeof navigator.mediaDevices?.getDisplayMedia === "function" ? pickFrame : undefined,
        transcribe: current && context.direct && /^(pt|en)(-|$)/i.test(locale) ? transcribe : undefined,
        selectRegion: current && context.direct ? () => invoke<Region | null>("lens_region") : undefined,
        async request(signal, body) {
          if (!current || signal.aborted) throw new Error();
          const { server, org, account } = current;
          const response = await invoke<{ status: number; body: string }>("lens_request", {
            server,
            org,
            account,
            body: body ?? null,
          });
          if (signal.aborted || response.status !== 200) throw new Error();
          const answer = JSON.parse(response.body);
          if (!body && answer.account !== account) throw new Error();
          return answer;
        },
      }}
    >
      <details className="lens-shortcut" data-conflict={conflict || undefined} open={conflict || undefined}>
        <summary>
          {t("Global shortcut", "Atalho global")} · {shortcut || t("Off", "Desativado")}
        </summary>
        <select
          aria-label={t("Global shortcut", "Atalho global")}
          disabled={changing}
          value={shortcut}
          onChange={async (e) => {
            const value = e.currentTarget.value;
            setChanging(true);
            try {
              await invoke("lens_shortcut", { value });
              setShortcut(value);
              setConflict(false);
            } catch {
              setConflict(true);
            } finally {
              setChanging(false);
            }
          }}
        >
          <option value="">{t("Off", "Desativado")}</option>
          {shortcut === "Auto" && (
            <option value="Auto" disabled>
              {t("Automatic · click to select", "Automático · clique para selecionar")}
            </option>
          )}
          {[
            "Point",
            "Alt+Shift+L",
            "Alt+Shift+O",
            "Control+Shift+Space",
            "Control+Alt+L",
            ...(navigator.platform.startsWith("Mac") ? ["Alt+Space"] : []),
          ].map((key) => (
            <option key={key} value={key}>
              {key === "Point"
                ? navigator.platform.startsWith("Mac")
                  ? t("Hold Control + Option", "Segure Control + Option")
                  : t("Hold Control + Windows", "Segure Control + Windows")
                : key}
            </option>
          ))}
        </select>
        {conflict && (
          <p role="alert">
            {t(
              "Shortcut unavailable. Try another combination or use the Orbit menu.",
              "Atalho indisponível. Escolha outra combinação ou use o menu do Orbit.",
            )}
          </p>
        )}
      </details>
      {!context.direct && !navigator.mediaDevices?.getDisplayMedia && (
        <p role="status">
          {t(
            "This webview has no screen picker. You can crop a local image or review text.",
            "Esta janela não oferece captura de tela. Recorte uma imagem local ou analise texto.",
          )}
        </p>
      )}
    </LensPanel>
  );
}
createRoot(document.getElementById("lens")!).render(<NativeLens />);
