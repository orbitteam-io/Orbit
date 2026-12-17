import { useEffect, useRef, useState } from "react";
import { type ComputerStatus, inDesktopApp, thisMac } from "../../lib/desktop";
import { handoff, save } from "./desk-export";

type Props = {
  orgId: string;
  agent: { id: string; name: string };
  initialGoal?: string;
  text?: string;
  back: () => void;
  onLens?: () => void;
  pt: boolean;
};

export function ComputerUse({ orgId, agent, text, back, onLens, pt, initialGoal }: Props) {
  const t = (en: string, br: string) => (pt ? br : en);
  const desktop = inDesktopApp();
  const [current, setStatus] = useState<ComputerStatus>();
  const status =
    current?.agentId && current.agentId !== agent.id
      ? { ...current, state: current.running ? "busy" : "idle", steps: 0, actions: [], result: "" }
      : current;
  const [goal, setGoal] = useState(initialGoal ?? "");
  const [task, setTask] = useState(initialGoal !== undefined);
  const starting = useRef(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const sequence = useRef(0);
  const live = useRef(false);
  const active = status?.running === true;
  const enabled = status?.allowed === true;
  const supported = status?.available === true;
  const reviewed =
    !!text?.trim() && text.length <= 8000 && agent.name.length <= 80 && !/[\p{Cf}]/u.test(agent.name + text);
  const labels = new Map([
    ["move", t("Move pointer", "Mover ponteiro")],
    ["click", t("Click", "Clique")],
    ["right_click", t("Right-click", "Clique direito")],
    ["double_click", t("Double-click", "Clique duplo")],
    ["type", t("Type", "Digitar")],
    ["scroll", t("Scroll", "Rolar")],
    ["key", t("Navigation key", "Tecla de navegação")],
    ["drag", t("Drag", "Arrastar")],
    ["wait", t("Wait", "Aguardar")],
  ]);
  const activity = (status?.actions ?? []).slice(-12).flatMap((op, position) => {
    const label = labels.get(op);
    return label ? [{ step: position + 1, label }] : [];
  });
  const states: Record<string, string> = {
    idle: enabled ? t("Ready on this computer", "Pronto neste computador") : t("Access is off", "Acesso desativado"),
    connecting: t("Checking the workspace and selected Orbi…", "Conferindo workspace e Orbi…"),
    select: t("Choose the area in the floating Orbit bar.", "Escolha a área na barra flutuante do Orbit."),
    thinking: t("Examining the selected area…", "Analisando a área selecionada…"),
    review: t("Check the proposed action in the floating bar.", "Confira a ação proposta na barra flutuante."),
    working: t("Checking the result…", "Conferindo o resultado…"),
    changed: t(
      "Stopped because the window, focus or selected area changed.",
      "A janela, o foco ou a área mudou. Controle interrompido.",
    ),
    accessibility: t(
      "On your Mac, open System Settings → Privacy & Security → Accessibility. Allow Orbit, then restart the app.",
      "No Mac, abra Ajustes do Sistema → Privacidade e Segurança → Acessibilidade. Permita o Orbit e reinicie o aplicativo.",
    ),
    screenRecording: t(
      "On your Mac, allow Orbit to record the screen in System Settings → Privacy & Security. Then restart Orbit.",
      "No Mac, permita que o Orbit grave a tela em Ajustes do Sistema → Privacidade e Segurança. Depois reinicie o Orbit.",
    ),
    permission: status?.wayland
      ? t(
          "Check the Wayland portals, PipeWire, GStreamer and accessibility. Use one monitor at 100% scale.",
          "Confira os portais do Wayland, PipeWire, GStreamer e acessibilidade. Use um monitor com escala de 100%.",
        )
      : t(
          "Check system permissions for screen capture, accessibility and the stop shortcut.",
          "Confira as permissões de captura, acessibilidade e o atalho de parada.",
        ),
    update: t(
      "Update the workspace to use your AI plan. No screen image was sent.",
      "Atualize o workspace para usar o plano de IA. Nenhuma imagem foi enviada.",
    ),
    offline: t(
      "Connect or update the computer running your AI plan.",
      "Conecte ou atualize o computador vinculado ao plano de IA.",
    ),
    planBusy: t(
      "Your plan is busy or unavailable. Try again later.",
      "Seu plano está ocupado ou indisponível. Tente novamente mais tarde.",
    ),
    connection: t(
      "Check the connection to your AI plan and its usage limit.",
      "Confira a conexão e o limite de uso do seu plano de IA.",
    ),
    model: t(
      "Connect a supported AI plan to this Orbi on an online computer.",
      "Conecte um plano de IA compatível a este Orbi em um computador online.",
    ),
    invalid: t(
      "Unsupported proposal or keyboard character. Session ended.",
      "Proposta ou caractere incompatível. Sessão encerrada.",
    ),
    helper: t("The desktop controller did not start or closed.", "O controle do desktop não iniciou ou fechou."),
    busy: t("Another session is active on this computer.", "Há outra sessão ativa neste computador."),
    stopped: t("Stopped. Previous actions remain.", "Interrompido. As ações anteriores foram mantidas."),
    stopping: t("Stopping…", "Interrompendo…"),
    done: t("The Orbi reported completion. Check the result.", "O Orbi informou que terminou. Confira o resultado."),
    handoff: t("Your attention is needed.", "Sua intervenção é necessária."),
    limit: t("Step limit reached.", "Limite de ações atingido."),
  };
  useEffect(() => {
    if (!desktop) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const id = sequence.current;
      try {
        const next = await thisMac.computerUse(orgId, "status", pt);
        if (!closed && id === sequence.current && !starting.current) {
          setStatus(next);
          live.current = next.running;
          setFailed(false);
        }
      } catch {
        if (!closed && id === sequence.current) setFailed(true);
      }
      if (!closed) timer = setTimeout(poll, live.current ? 600 : 3000);
    }
    void poll();
    return () => {
      closed = true;
      clearTimeout(timer);
      sequence.current++;
      if (live.current) void thisMac.computerUse(orgId, "stop", pt).catch(() => {});
    };
  }, [orgId, pt, desktop]);
  async function action(op: "allow" | "off" | "start" | "stop") {
    const id = ++sequence.current;
    if (op === "start") {
      live.current = true;
      starting.current = true;
    }
    setPending(true);
    try {
      const next = await thisMac.computerUse(
        orgId,
        op,
        pt,
        op === "start" ? { agentId: agent.id, goal: goal.trim(), ...(!enabled ? { once: true } : {}) } : undefined,
      );
      if (id !== sequence.current) {
        if (op === "start" && next.running) void thisMac.computerUse(orgId, "stop", pt).catch(() => {});
        return;
      }
      sequence.current++;
      setStatus(next);
      live.current = next.running;
      setFailed(false);
    } catch {
      if (id === sequence.current) {
        setFailed(true);
        // A lost acknowledgement can still mean the helper started.
        if (op === "start") void thisMac.computerUse(orgId, "stop", pt).catch(() => {});
      }
    } finally {
      if (op === "start") starting.current = false;
      setPending(false);
    }
  }
  const compose = task || active;
  return (
    <section className="orb-main orb-use orb-native">
      <header className="orb-cu-title">
        <h2>{t("Computer use", "Uso do computador")}</h2>
        {compose && !active && (
          <button type="button" disabled={pending} onClick={() => setTask(false)}>
            {t("Access settings", "Permissões")}
          </button>
        )}
      </header>
      {!compose && desktop && (supported || enabled) && (
        <div className="orb-box orb-cu-permission">
          <div>
            <h3>{t("Control this computer", "Controlar este computador")}</h3>
            <p>
              {enabled
                ? t(
                    "Orbis can see the area you select and use your mouse and keyboard. Turn this off to be asked next time.",
                    "Os Orbis podem ver a área selecionada e usar o mouse e o teclado. Desative para que o Orbit peça permissão na próxima vez.",
                  )
                : t(
                    "Allow Orbis to see the area you select and use your mouse and keyboard. Orbit remembers this choice for this account and workspace on this device.",
                    "Permita que os Orbis vejam a área selecionada e usem o mouse e o teclado. O Orbit lembra sua escolha nesta conta e neste workspace, neste dispositivo.",
                  )}
            </p>
          </div>
          <button
            type="button"
            disabled={pending || (failed && !enabled)}
            onClick={() => action(enabled ? "off" : "allow")}
          >
            {enabled ? t("Turn off", "Desativar") : t("Allow", "Permitir")}
          </button>
        </div>
      )}
      {desktop && !status && !failed && <p role="status">{t("Checking access…", "Conferindo acesso…")}</p>}
      {!compose && supported && (
        <div className="orb-cu-shortcuts">
          <button type="button" disabled={failed || pending || status?.state === "busy"} onClick={() => setTask(true)}>
            {t("New task with ", "Nova tarefa com ")}
            {agent.name} <span aria-hidden="true">→</span>
          </button>
          {status?.state === "busy" && <span role="status">{states.busy}</span>}
        </div>
      )}
      {!desktop || (status && !supported) ? (
        <div className="orb-box">
          <div>
            <h3>
              {status?.wayland
                ? t("Switch to an X11 session", "Use uma sessão X11")
                : t("Orbit Desktop required", "Requer o Orbit Desktop")}
            </h3>
            <p>
              {status?.wayland
                ? t(
                    "This Wayland session lacks the desktop pilot or its portal dependencies. X11 is also supported.",
                    "O piloto ou os recursos do portal não estão disponíveis nesta sessão Wayland. O X11 também é compatível.",
                  )
                : t(
                    "Use Orbit Desktop on Windows, macOS or Linux. Browsers cannot control the computer.",
                    "Use o Orbit Desktop no Windows, macOS ou Linux. O navegador não pode controlar o computador.",
                  )}
            </p>
          </div>
        </div>
      ) : null}
      {desktop && compose && (supported || active) && (
        <div className="orb-canvas">
          <header>
            <strong>{agent.name}</strong>
            <span role="status" className={active ? "orb-cu-active" : ""}>
              {states[status?.state ?? "idle"]} {status?.steps ? ` · ${status.steps}/12` : ""}
            </span>
          </header>
          {!active && (
            <>
              <label htmlFor="orbit-computer-goal">{t("What should I do?", "O que devo fazer?")}</label>
              <textarea
                id="orbit-computer-goal"
                disabled={active || pending}
                rows={3}
                value={goal}
                maxLength={1600}
                onChange={(e) => setGoal(e.target.value)}
                placeholder={t(
                  "Fill the empty title field with Project review.",
                  "Preencha o título vazio com Revisão do projeto.",
                )}
              />
              {text && text.length <= 1600 && !active && (
                <button type="button" disabled={pending} onClick={() => setGoal(text)}>
                  {t("Use selected reply", "Usar resposta selecionada")}
                </button>
              )}
            </>
          )}
          {activity.length > 0 && (
            <ol className="orb-cu-activity" aria-label={t("Actions performed", "Ações realizadas")}>
              {activity.map(({ step, label }) => (
                <li key={step}>
                  <span>{step}</span>
                  {label}
                </li>
              ))}
            </ol>
          )}
          {status?.result && <p className="orb-result">{status.result}</p>}
          <p>
            {status?.wayland
              ? active
                ? t(
                    "Stop here or use the shortcut assigned by your desktop.",
                    "Pare aqui ou use o atalho definido pelo sistema.",
                  )
                : t(
                    "Wayland pilot · Use one display at 100% scale. The system asks to share the display locally. Only your selection goes to the AI plan. Review each action manually.",
                    "Piloto Wayland · Use um monitor com escala de 100%. O sistema solicita o compartilhamento local da tela. Só a seleção vai para o plano de IA. Revise cada ação manualmente.",
                  )
              : active
                ? t("Stop anytime with Ctrl + Shift + F8.", "Pare quando quiser com Ctrl + Shift + F8.")
                : t(
                    "Your selection goes to your connected AI plan. Keep private data outside it. Review each action or enable a 4-second countdown for this task in the floating bar.",
                    "A seleção vai para seu plano de IA conectado. Deixe dados privados de fora. Na barra flutuante, revise cada ação ou ative a contagem de 4 segundos para esta tarefa.",
                  )}
          </p>
          {active ? (
            <button key="stop" type="button" className="orb-stop" onClick={() => action("stop")}>
              {t("Stop", "Parar")}
            </button>
          ) : (
            <button
              type="button"
              className="orb-native-start"
              disabled={failed || !goal.trim() || pending || status?.state === "busy"}
              onClick={() => action("start")}
            >
              {enabled ? t("Start task", "Iniciar tarefa") : t("Allow for this task", "Permitir nesta tarefa")}
            </button>
          )}
        </div>
      )}
      {failed && (
        <p role="alert">
          {status?.wayland
            ? t(
                "Desktop connection lost. Use the system stop shortcut or end sharing in the desktop portal.",
                "Conexão perdida. Use o atalho de parada ou encerre o compartilhamento no portal do sistema.",
              )
            : t(
                "Could not reach the desktop controller. Check your session and app version. Use Ctrl + Shift + F8 to stop a running task.",
                "Não foi possível acessar o controle. Confira a sessão e a versão do aplicativo. Use Ctrl + Shift + F8 para interromper uma tarefa.",
              )}
        </p>
      )}
      {onLens && !active && (!desktop || compose || !supported) && (
        <button type="button" className="orb-link" onClick={onLens}>
          {t("Ask about the screen with Lens", "Perguntar sobre a tela com o Lens")}
        </button>
      )}
      {!desktop && reviewed && text && (
        <button
          type="button"
          className="orb-link"
          onClick={() => save("Orbit.orbi", handoff(agent.name, text), "application/json")}
        >
          {t("Export for the legacy Windows pilot (.orbi)", "Exportar para o piloto anterior do Windows (.orbi)")}
        </button>
      )}
      <button type="button" className="orb-link" onClick={back}>
        ← {active ? t("Stop and return to chat", "Parar e voltar à conversa") : t("Back to chat", "Voltar à conversa")}
      </button>
    </section>
  );
}
