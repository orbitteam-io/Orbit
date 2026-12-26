import { productNames } from "@cyryx-orbit/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { inDesktopApp } from "../../lib/desktop";
import { ComputerUse } from "./ComputerUse";
import { Dining } from "./Dining";
import { handoff, save } from "./desk-export";
import { Rounds } from "./Rounds";
import { pilotRequest } from "./request";
import "./desk.css";

type Agent = { id: string; name: string; role: string };
export type DeskMessage = {
  id: string;
  mine: boolean;
  body: string;
  at: string;
  files: string[];
  runId: string | null;
};
export type Feed = {
  messages: DeskMessage[];
  run: null | {
    id: string;
    status: string;
    trigger: string;
    reply: string | null;
    steps: { seq: number; kind: string; at: string }[];
  };
};
type Task = { body: string; requestId: string };
type Props = {
  orgId: string;
  locale: string;
  dining: boolean;
  onLens?: () => void;
  initialBrief?: string;
  initialMeal?: string;
  demo?: boolean;
};
type Mode = "round" | "work" | "dining" | "computer";
function Planet({ index, live = false }: { index: number; live?: boolean }) {
  return (
    <span className={"orb-face orb-tone-" + (index % 4) + (live ? " orb-awake" : "")} aria-hidden="true">
      <i />
      <i />
    </span>
  );
}
export function Desk(props: Props) {
  const { locale, orgId, dining, demo } = props;
  const pt = locale.startsWith("pt");
  const t = (en: string, br: string) => (pt ? br : en);
  const [agents, setAgents] = useState<Agent[]>();
  const [error, fail] = useState(false);
  const [reload, load] = useState(0);
  const [index, pick] = useState(0);
  const [computerGoal, setComputerGoal] = useState<string>();
  const [mode, change] = useState<Mode>(props.initialMeal ? "dining" : props.initialBrief ? "round" : "work");
  const [brief, edit] = useState(props.initialMeal ?? props.initialBrief ?? "");
  const [draft, prepare] = useState<{ agentId: string; text: string }>();
  function collaborate(text: string) {
    edit(text);
    change("round");
  }
  function finalize(id: string, text: string) {
    const ix = agents?.findIndex((a) => a.id === id) ?? -1;
    if (ix < 0) return;
    pick(ix);
    prepare({ agentId: id, text });
    change("work");
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: manual recovery retries the directory
  useEffect(() => {
    const abort = new AbortController();
    fail(false);
    pilotRequest<{ agents: Agent[] }>(orgId, "team", undefined, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) setAgents(result.agents);
      })
      .catch(() => {
        if (!abort.signal.aborted) fail(true);
      });
    return () => abort.abort();
  }, [orgId, reload]);
  const agent = agents?.[index];
  return (
    <section className="orb-shell" aria-label="Orbit">
      <aside className="orb-nav">
        <div className="orb-brand">
          <span className="orb-logo" aria-hidden="true" />
          Orbit
        </div>
        <small>{demo ? "Demonstração local" : t("Your Orbis", "Seus Orbis")}</small>
        {agents?.map((a, i) => (
          <button
            key={a.id}
            type="button"
            aria-pressed={index === i && mode === "work"}
            onClick={() => {
              prepare(undefined);
              pick(i);
              change("work");
            }}
          >
            <Planet index={i} />
            <b>{a.name}</b>
          </button>
        ))}
        {agents && agents.length > 1 && (
          <button
            type="button"
            aria-pressed={mode === "round"}
            onClick={() => {
              if (mode !== "round") collaborate("");
            }}
          >
            <svg
              aria-hidden="true"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.65"
            >
              <circle cx="9" cy="8" r="3.5" />
              <path d="M2.5 20v-1a6.5 5 0 0 1 13 0v1M15 5a3.5 3.5 0 0 1 0 7M17 14a5.5 5 0 0 1 4.5 5v1" />
            </svg>
            {t("Work together", "Trabalho em equipe")}
          </button>
        )}
        {props.onLens && (
          <button type="button" onClick={props.onLens}>
            <svg
              width="24"
              height="24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.65"
              viewBox="0 0 24 24"
              aria-hidden="true"
            >
              <path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />
              <circle cx="12" cy="12" r="4" />
            </svg>
            {productNames.lensFull}
          </button>
        )}
        {dining && (
          <button
            type="button"
            aria-pressed={mode === "dining"}
            onClick={() => {
              if (mode !== "dining") {
                edit("");
                change("dining");
              }
            }}
          >
            <span className="orb-icon" aria-hidden="true">
              ◷
            </span>
            {t("Test dining", "Testar reservas")}
          </button>
        )}
        <button
          type="button"
          className="orb-gear ac-iconline"
          aria-pressed={mode === "computer"}
          onClick={() => {
            setComputerGoal(undefined);
            change("computer");
          }}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            aria-hidden="true"
          >
            <rect x="2" y="3" width="20" height="14" rx="3" />
            <path d="M12 17v4M7 21h10" />
          </svg>
          {t("Computer use", "Uso do computador")}
        </button>
      </aside>
      {mode === "dining" ? (
        <DiningDesk {...props} onBrief={collaborate} initialBrief={brief} />
      ) : !agent ? (
        <div className="orb-center">
          {error ? (
            <button type="button" onClick={() => load((i) => i + 1)}>
              {t("Reload Orbis", "Recarregar Orbis")}
            </button>
          ) : agents ? (
            t("No Orbi is available for this account.", "Não há Orbis disponíveis para esta conta.")
          ) : (
            t("Loading…", "Carregando…")
          )}
        </div>
      ) : mode === "round" && agents && agents.length > 1 ? (
        <Rounds {...props} primary={agent.id} agents={agents} seed={brief} onDraft={finalize} />
      ) : (
        <Conversation
          key={agent.id}
          initialText={draft?.agentId === agent.id ? draft.text : mode === "round" ? brief : ""}
          onConsumed={() => prepare(undefined)}
          collaborate={agents && agents.length > 1 ? collaborate : undefined}
          toDining={
            dining
              ? (text) => {
                  edit(text);
                  change("dining");
                }
              : undefined
          }
          {...props}
          index={index}
          agent={agent}
          computer={mode === "computer"}
          computerGoal={computerGoal}
          onComputer={(on, goal) => {
            setComputerGoal(goal);
            change(on ? "computer" : "work");
          }}
        />
      )}
    </section>
  );
}
function DiningDesk({ locale, orgId, demo, initialBrief, onBrief }: Props & { onBrief: (text: string) => void }) {
  const pt = locale.startsWith("pt");
  const [query, setQuery] = useState(
    initialBrief ||
      (pt
        ? "Jantar para seis pessoas na sexta às 19h em São Francisco"
        : "Dinner for six people in San Francisco on Friday at 7 pm"),
  );
  const [sent, setSent] = useState("");
  return (
    <div className="orb-main orb-meal">
      <h2>{pt ? "Reservas · Simulação" : "Dining · Simulation"}</h2>
      <p>
        {pt
          ? "Este exemplo consulta apenas o inventário fictício de São Francisco. Nenhum pedido vai a um restaurante."
          : "This example searches fictional San Francisco inventory only. No request reaches a restaurant."}
      </p>
      {!sent ? (
        <form
          className="orb-composer"
          onSubmit={(e) => {
            e.preventDefault();
            if (query.trim()) setSent(query.trim());
          }}
        >
          <textarea
            aria-label={pt ? "Pedido de reserva" : "Dining request"}
            value={query}
            maxLength={1500}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button type="submit" disabled={!query.trim()}>
            {pt ? "Buscar mesas" : "Find tables"} ↑
          </button>
        </form>
      ) : (
        <>
          <p className="orb-mine">{sent}</p>
          <button type="button" className="orb-link" onClick={() => setSent("")}>
            {pt ? "Editar busca" : "Edit search"}
          </button>
          <Dining
            onBrief={onBrief}
            initialRequest={sent}
            orgId={orgId}
            locale={locale}
            assistantSearch
            teamEnabled={!demo}
          />
        </>
      )}
    </div>
  );
}
function Conversation({
  initialText,
  onConsumed,
  collaborate,
  toDining,
  agent,
  index,
  orgId,
  locale,
  computer,
  computerGoal,
  onComputer,
  onLens,
  demo,
}: Props & {
  initialText: string;
  onConsumed: () => void;
  collaborate?: (text: string) => void;
  toDining?: (text: string) => void;
  agent: Agent;
  index: number;
  computer: boolean;
  computerGoal?: string;
  onComputer: (on: boolean, goal?: string) => void;
}) {
  const pt = locale.startsWith("pt");
  const t = (en: string, br: string) => (pt ? br : en);
  const [feed, setFeed] = useState<Feed>();
  const [query, setQuery] = useState(initialText);
  const [busy, setBusy] = useState(false);
  const [retry, remember] = useState<Task>();
  const [sent, mark] = useState<string>();
  const [revision, refresh] = useState(0);
  const [issue, notify] = useState("");
  const [failed, offline] = useState(false);
  const [chosen, pick] = useState<string>();
  const guard = useRef(false);
  const log = useRef<HTMLDivElement>(null);
  const path = "team/" + agent.id + "/desk";
  const dm = "/org/" + encodeURIComponent(orgId) + "/dm/agent/" + encodeURIComponent(agent.id);
  const again = () => refresh((i) => i + 1);
  const run = feed?.run;
  const running = run?.status === "running" || run?.status === "queued";
  const latest = feed?.messages.findLast((m) => !m.mine && m.body.trim());
  const selected = chosen ? feed?.messages.find((m) => m.id === chosen && !m.mine) : latest;
  const statuses: Record<string, string> = {
    queued: t("Queued", "Na fila"),
    running: t("Working", "Trabalhando"),
    waiting_approval: t("Needs approval", "Aguardando aprovação"),
    waiting_input: t("Needs your input", "Precisa da sua resposta"),
    failed: t("Interrupted", "Execução interrompida"),
    canceled: t("Stopped", "Execução cancelada"),
    done: t("Run finished", "Execução encerrada"),
  };
  const titles: Record<string, string> = {
    context: t("Context prepared", "Contexto preparado"),
    model_call: t("Model call", "Consulta ao modelo"),
    message: t("Response", "Resposta"),
    tool_call: t("Tool requested", "Ferramenta acionada"),
    tool_result: t("Tool returned", "Retorno da ferramenta"),
    approval: t("Approval", "Aprovação"),
    error: t("Error", "Erro"),
    organize: "Texto estruturado",
    check: "Documento conferido",
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: the refresh button restarts the reader
  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const update = async () => {
      try {
        const data = await pilotRequest<Feed>(orgId, path, undefined, abort.signal);
        if (abort.signal.aborted) return;
        setFeed(data);
        offline(false);
        const active = data.run?.status;
        const waiting =
          sent &&
          data.messages.some((m) => m.id === sent) &&
          data.run?.trigger !== sent &&
          !data.messages.some((m) => !m.mine && m.at > (data.messages.find((x) => x.id === sent)?.at ?? ""));
        if (!demo)
          timer = setTimeout(update, active === "running" || active === "queued" ? 1800 : waiting ? 4500 : 12000);
      } catch (e) {
        if (abort.signal.aborted) return;
        offline(true);
        if ([401, 403, 404].includes((e as { status?: number }).status ?? 0)) {
          setFeed(undefined);
          setQuery("");
          remember(undefined);
          pick(undefined);
        }
      }
    };
    void update();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [orgId, path, revision, sent, demo]);
  const last = feed?.messages.at(-1)?.id;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll once per new message, never for polling alone
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [last, computer]);
  async function submit(task: Task) {
    if (guard.current) return;
    guard.current = true;
    setBusy(true);
    notify("");
    try {
      const x = await pilotRequest<{ id: string; notice: boolean }>(orgId, path, task);
      onConsumed();
      mark(x.id);
      pick(undefined);
      remember(undefined);
      setQuery("");
      if (x.notice)
        notify(
          t(
            "Open the DM to check why the Orbi may not reply.",
            "Abra a conversa para conferir por que o Orbi pode não responder.",
          ),
        );
    } catch (e) {
      const code = (e as { status?: number }).status;
      if (!code || code >= 500) {
        remember(task);
        notify(
          t(
            "Delivery uncertain. Retry checks the same request.",
            "Envio incerto. A nova tentativa usa o mesmo pedido.",
          ),
        );
      } else {
        remember(undefined);
        notify(
          t("Request refused. Review permissions and content.", "Pedido recusado. Confira suas permissões e o texto."),
        );
      }
    } finally {
      guard.current = false;
      setBusy(false);
      again();
    }
  }
  const awaiting = !demo && sent && feed?.messages.at(-1)?.id === sent && run?.trigger !== sent;
  const status = failed
    ? t("Update unavailable", "Sem atualização")
    : busy
      ? t("Sending…", "Enviando…")
      : awaiting
        ? t("Message sent", "Mensagem enviada")
        : run
          ? statuses[run.status]
          : t("Ready", "Disponível");
  const sample = demo
    ? "Lançamento do Orbit\nDecisão: começar com uma equipe piloto.\nAção: Marina prepara a apresentação até sexta.\nPendente: validar a agenda com a equipe."
    : t(
        "Prepare a one-page launch brief with the decisions, owners and open questions from these notes.\n",
        "Prepare um briefing de uma página com decisões, responsáveis e pendências destas anotações.\n",
      );
  if (computer && !demo)
    return (
      <ComputerUse
        key={computerGoal === undefined ? "settings" : "task"}
        initialGoal={computerGoal}
        orgId={orgId}
        agent={agent}
        pt={pt}
        text={failed ? undefined : selected?.body}
        back={() => onComputer(false)}
        onLens={onLens}
      />
    );
  if (computer)
    return (
      <ComputerPanel
        text={failed ? undefined : selected?.body}
        agent={agent.name}
        onLens={onLens}
        back={() => onComputer(false)}
        pt={pt}
        demo={demo}
      />
    );
  return (
    <div className="orb-main">
      <header className="orb-top">
        <Planet index={index} live={!!running && !failed} />
        <div>
          <h2>{agent.name}</h2>
          <span role="status">
            {status} {demo ? " · Sem IA externa" : ""}
          </span>
        </div>
        <button type="button" aria-label={t("Refresh", "Atualizar")} onClick={again}>
          ↻
        </button>
        {!demo && <a href={dm}>{t("Open chat", "Conversa completa")} ↗</a>}
      </header>
      <div ref={log} className="orb-log">
        {!feed?.messages.length && !failed && (
          <div className="orb-center">
            <Planet index={index} />
            <h3>{demo ? "O que vamos organizar?" : t("What should I work on?", "O que você quer que eu entregue?")}</h3>
            <p>
              {demo
                ? "Cole suas anotações para separar decisões, ações e pendências. A demonstração usa regras locais."
                : t(
                    "Send a task to this Orbi’s existing direct conversation. Its connected tools and approvals apply.",
                    "Envie a tarefa à conversa privada deste Orbi. Valem as ferramentas e aprovações configuradas para ele.",
                  )}
            </p>
            <button className="orb-example" type="button" disabled={busy || !!retry} onClick={() => setQuery(sample)}>
              {demo ? "Experimentar com anotações" : t("Start a brief", "Preparar briefing")} ↗
            </button>
          </div>
        )}
        {feed?.messages.map((m) => (
          <article key={m.id} className={m.mine ? "orb-mine" : "orb-answer"}>
            {!m.mine && <b>{agent.name}</b>}
            <div>{m.body}</div>
            {m.files.map((file, i) => (
              <a href={dm} key={file + String(i)}>
                {file} ↗
              </a>
            ))}
            {!m.mine && m.body.trim() && (
              <div className="orb-output">
                <span className="orb-paper" aria-hidden="true">
                  ≡
                </span>
                <span>
                  {demo ? agent.role : t("Response", "Resposta")} · {m.body.length} {t("characters", "caracteres")}
                </span>
                {collaborate && (
                  <button type="button" disabled={failed || m.body.length > 8000} onClick={() => collaborate(m.body)}>
                    {t("Delegate", "Delegar")}
                  </button>
                )}
                <button type="button" onClick={() => save("Orbit.md", m.body, "text/markdown")}>
                  {t("Download", "Baixar")} ↓
                </button>
                <button
                  type="button"
                  onClick={() => {
                    pick(m.id);
                    onComputer(true, m.body.length <= 1600 ? m.body : "");
                  }}
                >
                  {t("Computer use", "Uso do computador")}
                </button>
              </div>
            )}
          </article>
        ))}
        {run && !awaiting && (
          <details key={run.id} className="orb-track" open={running || run.status.startsWith("waiting")}>
            <summary>
              {statuses[run.status]} · {run.steps.length} {t("recent steps", "etapas recentes")}
            </summary>
            {run.steps.map((s) => (
              <div key={s.seq}>
                <time>{new Date(s.at).toLocaleTimeString(locale)}</time> {titles[s.kind] ?? s.kind}
              </div>
            ))}
          </details>
        )}
        {run?.status.startsWith("waiting") && !demo && !awaiting && (
          <a className="orb-approval" href={dm}>
            {t("Review in the original conversation", "Revisar na conversa original")} →
          </a>
        )}
        {failed && (
          <p role="alert">
            {t(
              "Unable to verify the conversation. Refresh before continuing.",
              "Não foi possível verificar a conversa. Atualize para continuar.",
            )}
          </p>
        )}
      </div>
      {issue && (
        <div className="orb-notice" role="alert">
          {issue}{" "}
          {retry && (
            <button type="button" disabled={busy || failed} onClick={() => submit(retry)}>
              {t("Retry", "Tentar novamente")}
            </button>
          )}
        </div>
      )}
      <form
        className="orb-composer"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim() && !busy && !failed && !retry && feed)
            void submit({ body: query.trim(), requestId: crypto.randomUUID() });
        }}
      >
        <textarea
          rows={3}
          value={query}
          maxLength={8000}
          disabled={busy || !feed || failed}
          aria-label={t("Task", "Pedido")}
          onChange={(e) => {
            setQuery(e.target.value);
            if (retry) remember(undefined);
          }}
          placeholder={demo ? "Cole as anotações da reunião…" : t("Ask ", "Peça a ") + agent.name + "…"}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="orb-actions">
          {!demo && inDesktopApp() && (
            <button
              type="button"
              disabled={busy || failed || query.length > 1600}
              onClick={() => onComputer(true, query)}
            >
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                width="17"
                height="17"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.65"
                strokeLinecap="round"
              >
                <rect x="2.5" y="4" width="19" height="13" rx="2.5" />
                <path d="M12 17v3m-4 0h8" />
              </svg>
              {t("Use computer", "Usar computador")}
            </button>
          )}
          {collaborate && (
            <button type="button" disabled={!feed || failed || busy || !!retry} onClick={() => collaborate(query)}>
              {t("Assign team", "Delegar à equipe")}
            </button>
          )}
          {toDining &&
            query.trim().length <= 1500 &&
            /\b(?:jantar|mesa|restaurante|restaurant|dinner|reservar|almo[cç]o|lunch|booking)\b/i.test(query) && (
              <button type="button" disabled={!feed || failed || busy || !!retry} onClick={() => toDining(query)}>
                {t("Check tables · simulation", "Ver mesas · simulação")}
              </button>
            )}
          <small>
            {demo
              ? "Nesta aba · sem envio"
              : t("Private chat · usage may apply", "Conversa privada · pode consumir créditos")}
          </small>
          <button type="submit" disabled={!query.trim() || !feed || failed || busy || !!retry}>
            {demo ? "Organizar" : t("Send", "Enviar")} ↑
          </button>
        </div>
      </form>
    </div>
  );
}
function ComputerPanel({
  agent,
  text,
  back,
  onLens,
  pt,
  demo,
}: {
  agent: string;
  text?: string;
  back: () => void;
  onLens?: () => void;
  pt: boolean;
  demo?: boolean;
}) {
  const t = (en: string, br: string) => (pt ? br : en);
  const [grant, permit] = useState(false);
  const [position, show] = useState(0);
  const [active, run] = useState(false);
  const [stopped, interrupt] = useState(false);
  const sample = text?.trim() || t("Orbit · Draft ready for review", "Orbit · Rascunho pronto para revisão");
  const letters = Array.from(sample);
  const abort = useRef(false);
  const stop = useCallback(() => {
    abort.current = true;
    interrupt(true);
    run(false);
  }, []);
  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" || (e.ctrlKey && e.shiftKey && e.key === "F8")) stop();
    };
    document.addEventListener("keydown", key);
    const interval = setInterval(() => {
      if (abort.current) return;
      show((n) => Math.min(n + Math.max(1, Math.ceil(letters.length / 150)), letters.length));
    }, 42);
    return () => {
      clearInterval(interval);
      document.removeEventListener("keydown", key);
    };
  }, [active, letters.length, stop]);
  useEffect(() => {
    if (position === letters.length) run(false);
  }, [letters.length, position]);
  const ready = !!text?.trim() && text.length <= 8000 && agent.length <= 80 && !/[\p{Cf}]/u.test(agent + text);
  return (
    <div className="orb-main orb-use">
      <h2>{t("Computer use", "Uso do computador")}</h2>
      <div className="orb-box">
        <div>
          <h3>{t("Control this computer", "Controlar este computador")}</h3>
          <p>
            {t(
              "Windows · Drag the download button into Orbit Computer, or open the .orbi file there. Review the text and allow control once for this account on this PC. Start a task with a blank Notepad page in focus.",
              "Windows · Arraste o botão de download para o Orbit Computer ou abra o arquivo .orbi nele. Revise o texto e autorize uma vez nesta conta e neste PC. Inicie a tarefa e selecione uma página vazia do Bloco de Notas.",
            )}
          </p>
          <p>
            {t(
              "Only the desktop app can read a small area, move the pointer and type. Stop in the floating bar or press Ctrl + Shift + F8. Turn off permission there at any time.",
              "Somente o aplicativo desktop pode ver um recorte da janela, mover o ponteiro e digitar. Use Parar na barra ou Ctrl + Shift + F8. A permissão pode ser desativada no aplicativo.",
            )}
          </p>
        </div>
        <button
          type="button"
          disabled={!ready}
          draggable={ready}
          onDragStart={(event) => {
            if (!ready) {
              event.preventDefault();
              return;
            }
            event.dataTransfer.effectAllowed = "copy";
            event.dataTransfer.setData("text/plain", "OrbitDocument/1 " + handoff(agent, sample));
          }}
          onClick={() => save("Orbit.orbi", handoff(agent, sample), "application/json")}
        >
          {t("Save .orbi", "Baixar .orbi")} ↓
        </button>
      </div>
      {!ready && (
        <p>
          {t(
            "Start with a text response of up to 8,000 characters.",
            "Escolha uma resposta de texto com até 8.000 caracteres.",
          )}
        </p>
      )}
      {ready && (
        <details className="orb-track">
          <summary>
            {t("Review the handoff", "Revisar a entrega")} {"\u00b7"} {agent}
          </summary>
          <p style={{ whiteSpace: "pre-wrap" }}>{sample}</p>
        </details>
      )}
      {onLens && (
        <div className="orb-box">
          <div>
            <h3>{t("Ask about your screen", "Perguntar sobre a tela")}</h3>
            <p>
              {t(
                "Use Lens to select a single frame, cover private areas and choose the Orbi before sending. You can export the edited answer.",
                "No Lens, selecione uma imagem da tela, cubra as partes privadas e escolha o Orbi antes de enviar. Você pode exportar a resposta editada.",
              )}
            </p>
          </div>
          <button type="button" onClick={onLens}>
            {t("Open Lens", "Abrir Lens")}
          </button>
        </div>
      )}
      <div className="orb-box orb-sim">
        <div>
          <h3>{t("Try the controls", "Experimentar os controles")}</h3>
          <p>
            {t(
              "Simulation in this tab only. No access to your computer.",
              "Simulação somente nesta aba. Sem acesso ao seu computador.",
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (grant) {
              stop();
              show(0);
            }
            permit(!grant);
          }}
        >
          {grant ? t("Turn off", "Desativar") : t("Allow simulation", "Permitir simulação")}
        </button>
      </div>
      <div className="orb-canvas">
        <header>
          <span>
            {t("Draft", "Rascunho")} · {agent}
          </span>
          {active ? (
            <button className="orb-stop" type="button" onClick={stop}>
              {t("Stop", "Parar")}
            </button>
          ) : (
            <button
              type="button"
              disabled={!grant}
              onClick={() => {
                abort.current = false;
                show(0);
                interrupt(false);
                run(true);
              }}
            >
              {t("Start simulation", "Iniciar simulação")}
            </button>
          )}
        </header>
        <pre>
          {letters.slice(0, position).join("")}
          {active && <i />}
        </pre>
        <small role="status">
          {!grant
            ? t("Simulation off", "Simulação desativada")
            : active
              ? t("Typing · Esc to stop", "Digitando · Esc para parar")
              : stopped
                ? t("Stopped", "Interrompido")
                : position === letters.length
                  ? t("Simulation complete", "Simulação concluída")
                  : t("Ready", "Pronto")}
        </small>
      </div>
      <button type="button" className="orb-link" onClick={back}>
        ← {demo ? "Voltar ao briefing" : t("Back to chat", "Voltar à conversa")}
      </button>
    </div>
  );
}
