import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Dining } from "../apps/web/src/features/master/Dining";
import { agenda, type Guest, reset } from "./dining-offline-request";
import "./dining-offline.css";

function LocalAgenda({ guest }: { guest: Guest }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const changed = () => redraw((v) => v + 1);
    window.addEventListener("orbit-dining-update", changed);
    return () => window.removeEventListener("orbit-dining-update", changed);
  }, []);
  const events = agenda(guest);
  return (
    <section className="demo-box demo-events" aria-label="Agenda local">
      <div className="demo-row">
        <h2>Agenda local</h2>
        <span className="demo-count">{events.length}</span>
      </div>
      <p aria-live="polite">
        {events.length === 0
          ? "Nenhum evento nesta sessão. Adicione um a partir de um comprovante."
          : "Eventos de 90 minutos no horário do restaurante."}
      </p>
      {events.map(({ offer, id, version }) => (
        <div className="demo-event" key={id}>
          <strong>{offer.name}</strong>
          <div>
            {new Date(offer.at).toLocaleDateString("pt-BR", {
              weekday: "short",
              day: "numeric",
              month: "short",
              timeZone: offer.zone,
            })}{" "}
            · {offer.time} · {offer.party} pessoas
          </div>
          <small>Versão {version} · teste local</small>
        </div>
      ))}
    </section>
  );
}
function Offline() {
  const [guest, choose] = useState<Guest>("A");
  const [generation, setGeneration] = useState(0);
  const [erase, setErase] = useState(false);
  const [light, setLight] = useState(false);
  return (
    <div className={"demo-frame" + (light ? " demo-light" : "")}>
      <header className="demo-head">
        <div className="demo-brand">
          <span className="demo-logo" aria-hidden="true" />
          Orbit <span>Labs</span>
        </div>
        <div className="demo-row">
          <span className="demo-status">Simulação offline</span>
          <button type="button" className="demo-plain" onClick={() => setLight(!light)}>
            {light ? "Modo escuro" : "Modo claro"}
          </button>
        </div>
      </header>
      <main className="demo-content">
        <div className="demo-intro">
          <div>
            <span className="demo-eyebrow">ORBIT &nbsp; / &nbsp; EXPERIÊNCIA DE TESTE</span>
            <h1>Reservas de mesa</h1>
            <p>Teste o pedido de um jantar, desde a escolha do horário até a alteração ou o cancelamento.</p>
          </div>
          <fieldset className="demo-switch" aria-label="Perfil de teste">
            {(["A", "B"] as const).map((id) => (
              <button
                type="button"
                key={id}
                aria-pressed={id === guest}
                onClick={() => {
                  choose(id);
                  setErase(false);
                }}
              >
                Sessão {id}
              </button>
            ))}
          </fieldset>
        </div>
        <div className="demo-grid">
          <div className="demo-box demo-work">
            <Dining key={guest + generation} orgId={guest} locale="pt-BR" />
          </div>
          <aside>
            <section className="demo-box demo-guide">
              <h2>Experimente</h2>
              <ol>
                <li>
                  <strong>Reserve para seis</strong>
                  <p>Consulte os horários e escolha uma mesa sem exigências. Confira os dados antes de confirmar.</p>
                </li>
                <li>
                  <strong>Alterne as sessões</strong>
                  <p>
                    Escolha um horário na sessão A. Consulte a mesma filial na B enquanto a seleção estiver bloqueada.
                  </p>
                </li>
                <li>
                  <strong>Recupere um pedido</strong>
                  <p>
                    Marque “Testar perda de resposta” antes de escolher a mesa. Após confirmar, verifique o pedido
                    original.
                  </p>
                </li>
              </ol>
            </section>
            <LocalAgenda guest={guest} />
            <div className="demo-note">
              <p>
                Tudo fica nesta aba. Recarregar apaga as duas sessões. O arquivo de calendário baixado permanece no
                dispositivo.
              </p>
              {erase ? (
                <div>
                  <strong>Apagar as duas sessões de teste?</strong>
                  <div className="demo-row">
                    <button
                      className="demo-plain"
                      type="button"
                      onClick={() => {
                        reset();
                        setGeneration((g) => g + 1);
                        choose("A");
                        setErase(false);
                      }}
                    >
                      Apagar testes
                    </button>
                    <button className="demo-plain" type="button" onClick={() => setErase(false)}>
                      Manter
                    </button>
                  </div>
                </div>
              ) : (
                <button className="demo-plain" type="button" onClick={() => setErase(true)}>
                  Reiniciar simulação
                </button>
              )}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
const host = document.getElementById("orbit");
if (host) createRoot(host).render(<Offline />);
