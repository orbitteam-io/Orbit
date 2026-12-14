import { useState } from "react";
import { createRoot } from "react-dom/client";
import { LensPanel } from "../packages/ui/src/lens/LensPanel";
import "../packages/ui/src/lens/lens.css";
import { Desk } from "../apps/web/src/features/master/Desk";
import "./desk-offline.css";

function Demo() {
  const [page, open] = useState<{ view: "desk" | "lens"; brief?: string; meal?: string }>({ view: "desk" });
  const [dark, switchMode] = useState(false);
  return (
    <div className={"desk-frame" + (dark ? " dark" : "")}>
      <header>
        <span>
          Orbit <span> / </span> Laboratório de produto
        </span>
        <button type="button" onClick={() => switchMode(!dark)}>
          {dark ? "Modo claro" : "Modo escuro"}
        </button>
      </header>
      <main>
        {page.view === "lens" ? (
          <div className="desk-lens">
            <LensPanel
              localOnly
              locale="pt-BR"
              onClose={() => open({ view: "desk" })}
              onBrief={(brief) => open({ view: "desk", brief })}
              onDining={(meal) => open({ view: "desk", meal })}
              connection={{
                origin: "Local",
                request: async () => {
                  throw new Error("Offline");
                },
              }}
            >
              <p>
                Sem IA ou conexão externa. Compare dois intervalos CSV em A e B, recorte uma imagem do dispositivo ou
                use o texto A como briefing. Ao sair, as demais seleções serão descartadas.
              </p>
            </LensPanel>
          </div>
        ) : (
          <Desk
            orgId="A"
            locale="pt-BR"
            initialBrief={page.brief}
            initialMeal={page.meal}
            onLens={() => open({ view: "lens" })}
            dining
            demo
          />
        )}
      </main>
      <footer>
        Ambiente de demonstração · Os Orbis organizam textos por regras locais. Reservas e controle do computador são
        simulados. Recarregar apaga esta sessão.
      </footer>
    </div>
  );
}
const node = document.getElementById("orbit");
if (node) createRoot(node).render(<Demo />);
