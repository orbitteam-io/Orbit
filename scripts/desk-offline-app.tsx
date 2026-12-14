import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Desk } from "../apps/web/src/features/master/Desk";
import "./desk-offline.css";

function Demo() {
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
        <Desk orgId="A" locale="pt-BR" dining demo />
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
