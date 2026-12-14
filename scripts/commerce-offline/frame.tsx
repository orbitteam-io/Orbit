import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Commerce } from "../../apps/web/src/features/master/Commerce";
import { reset } from "./session";

function App() {
  const [round, setRound] = useState(0);
  return (
    <>
      <header className="topline">
        <span className="brand">
          <span className="planet" aria-hidden="true" />
          Orbit <span>Labs</span>
        </span>
        <span className="offline">Simulação offline</span>
      </header>
      <main>
        <Commerce key={round} orgId="offline" locale="pt-BR" />
        <aside>
          <details>
            <summary>Como testar os imprevistos</summary>
            <ol>
              <li>
                Escolha <b>Mudança de preço</b> e compare duas opções. Ao confirmar, confira o novo valor e decida se
                ainda aceita.
              </li>
              <li>
                Em <b>Resposta interrompida</b>, confira o protocolo original. Nenhuma segunda compra será enviada.
              </li>
              <li>
                Em <b>Interrupção e recusa</b>, confira como o sistema trata uma resposta negativa depois da espera.
              </li>
              <li>Com um pedido confirmado, teste o cancelamento. O estorno requer outra confirmação.</li>
            </ol>
          </details>
          <div className="footer">
            <span>Os dados ficam na memória desta aba e desaparecem ao recarregar.</span>
            <button
              type="button"
              onClick={() => {
                reset();
                setRound((r) => r + 1);
              }}
            >
              Recomeçar
            </button>
          </div>
        </aside>
      </main>
    </>
  );
}

const element = document.getElementById("app");
if (!element) throw new Error("Missing application root");
createRoot(element).render(<App />);
