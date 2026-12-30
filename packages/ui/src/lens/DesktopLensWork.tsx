import { useEffect, useRef, useState } from "react";
import type { LensConnection } from "./LensPanel";

type State = "sent" | "queued" | "running" | "waiting_approval" | "waiting_input" | "done" | "failed" | "canceled";
type Approval = {
  id: string;
  title: string;
  detail: string;
  tool: string;
  params: Record<string, unknown>;
};
type Progress = { status: State; runId?: string; answer?: string; approval?: Approval };
type Props = {
  pt: boolean;
  name: string;
  target: string;
  request: LensConnection["request"];
  question: string;
  answer: string;
  valid: () => boolean;
  expired?: boolean;
  initiallyOpen?: boolean;
  onTracking?: (active: boolean) => void;
  onReturn?: (instruction: string, completed: boolean, answer?: string) => void;
};
const terminal = new Set(["canceled", "done", "failed"]);

export function LensWork({
  pt,
  name,
  target,
  request,
  question,
  answer,
  valid,
  expired,
  initiallyOpen,
  onTracking,
  onReturn,
}: Props) {
  const t = (en: string, br: string) => (pt ? br : en);
  const [open, show] = useState(!!initiallyOpen);
  const editor = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) editor.current?.focus();
  }, [open]);
  const [instruction, edit] = useState(question);
  const [evidence, review] = useState(answer.slice(0, 5500));
  const [task, setTask] = useState<{ requestId: string; instruction: string; evidence: string }>();
  const [state, update] = useState<Progress>();
  const [pending, wait] = useState(false);
  const [issue, fail] = useState(false);
  const active = useRef<AbortController | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const actions = useRef(request);
  actions.current = request;
  useEffect(() => {
    if (!expired) return;
    review("");
    setTask((value) => (value ? { ...value, evidence: "" } : value));
  }, [expired]);
  const texts: Record<State, string> = {
    sent: t("Sent to the private chat", "Enviado à conversa privada"),
    queued: t("Queued", "Na fila"),
    running: t("Working", "Em andamento"),
    waiting_input: t("Waiting for your input in the private chat", "Responda na conversa privada"),
    waiting_approval: t(
      "Review the approval request in the private chat",
      "Confira a solicitação de aprovação na conversa privada",
    ),
    done: t("Completed", "Concluído"),
    failed: t("Could not complete this task. Check the private chat.", "A tarefa falhou. Confira a conversa privada."),
    canceled: t("Stopped", "Interrompido"),
  };
  useEffect(
    () => () => {
      active.current?.abort();
      clearTimeout(timer.current);
    },
    [],
  );

  async function send(
    mode: "delegate" | "progress" | "stop" | "decision",
    job = task,
    decision?: { approvalId: string; decision: "approve" | "refuse" },
  ) {
    // Selection expiry may discard the source pixels while a submitted task keeps
    // running. The server still validates the account and workspace on every poll.
    if ((mode === "delegate" && (!valid() || active.current)) || (mode !== "delegate" && !job)) return;
    clearTimeout(timer.current);
    active.current?.abort();
    const ctrl = new AbortController();
    active.current = ctrl;
    const data = job ?? { requestId: crypto.randomUUID(), instruction: instruction.trim(), evidence: evidence.trim() };
    if (!job) {
      setTask(data);
      onTracking?.(true);
    }
    wait(mode !== "progress");
    fail(false);
    try {
      const body =
        mode === "delegate"
          ? { mode, target, ...data }
          : {
              mode,
              target,
              requestId: data.requestId,
              ...((mode === "stop" || mode === "decision") && state?.runId ? { runId: state.runId } : {}),
              ...(mode === "decision" ? decision : {}),
            };
      const result = (await actions.current(ctrl.signal, JSON.stringify(body))) as Progress;
      if (ctrl.signal.aborted) return;
      if (!Object.hasOwn(texts, result?.status)) throw new Error();
      update(result);
      if (!terminal.has(result.status) || (result.status === "done" && mode === "stop")) {
        const tracking = { requestId: data.requestId, instruction: "", evidence: "" };
        timer.current = setTimeout(() => void send("progress", tracking), mode === "delegate" ? 400 : 2800);
      }
    } catch {
      if (!ctrl.signal.aborted) fail(true);
    } finally {
      if (active.current === ctrl) active.current = undefined;
      if (!ctrl.signal.aborted) wait(false);
    }
  }

  const approval = state?.status === "waiting_approval" ? state.approval : undefined;
  if (!open)
    return (
      <button className="ol-start" type="button" onClick={() => show(true)}>
        {t("Start a task with ", "Iniciar tarefa com ")}
        {name}
      </button>
    );
  return (
    <section className="ol-work" aria-label={t("Agent task", "Tarefa do Orbi")}>
      <strong>{name}</strong>
      {!task ? (
        <>
          <label>
            {t("Task", "Tarefa")}
            <textarea
              ref={editor}
              placeholder={t("What should the Orbi do?", "O que o Orbi deve fazer?")}
              rows={2}
              value={instruction}
              maxLength={2000}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          <label>
            {t("Context to share", "Contexto a compartilhar")}
            <textarea rows={4} value={evidence} maxLength={5500} onChange={(e) => review(e.target.value)} />
          </label>
          {answer.length > 5500 && (
            <small>
              {t("Context shortened. Review it before starting.", "Contexto abreviado. Confira antes de iniciar.")}
            </small>
          )}
          <p>
            {t(
              "Only the text above is saved in your private chat. The Orbi can use connected tools under workspace approvals. Closing Lens leaves the task running.",
              "Só o texto acima será salvo na conversa privada. O Orbi poderá usar ferramentas conectadas com as aprovações do workspace. Fechar o Lens mantém a tarefa em andamento.",
            )}
          </p>
          <div className="ol-row">
            <button
              type="button"
              className="ol-send"
              disabled={!instruction.trim()}
              onClick={() => void send("delegate")}
            >
              {t("Start task", "Iniciar tarefa")}
            </button>
            <button type="button" onClick={() => (onReturn ? onReturn(instruction, false) : show(false))}>
              {t("Cancel", "Cancelar")}
            </button>
          </div>
        </>
      ) : (
        <>
          <p role="status">
            {approval
              ? t("Review this action before it runs", "Confira a ação antes de autorizar")
              : state
                ? texts[state.status]
                : t("Checking submission…", "Conferindo envio…")}
          </p>
          {state?.status === "done" && (
            <p className="ol-task-answer" dir="auto">
              {state.answer ||
                t("Open the private chat for the result.", "Abra a conversa privada para ver o resultado.")}
            </p>
          )}
          {approval && (
            <section className="ol-approval" aria-label={t("Action awaiting approval", "Ação aguardando aprovação")}>
              <strong>{approval.title}</strong>
              <p>{approval.detail}</p>
              <small>{approval.tool}</small>
              <pre>{JSON.stringify(approval.params, null, 2)}</pre>
              <div className="ol-row">
                <button
                  type="button"
                  className="ol-send"
                  disabled={pending}
                  onClick={() => void send("decision", task, { approvalId: approval.id, decision: "approve" })}
                >
                  {t("Approve this action", "Aprovar esta ação")}
                </button>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => void send("decision", task, { approvalId: approval.id, decision: "refuse" })}
                >
                  {t("Refuse", "Recusar")}
                </button>
              </div>
            </section>
          )}
          {onReturn && state && terminal.has(state.status) && (
            <button
              type="button"
              onClick={() => {
                onTracking?.(false);
                onReturn(instruction, state.status === "done", state.answer);
              }}
            >
              {t("Back to selection", "Voltar à seleção")}
            </button>
          )}
          {state?.runId && !terminal.has(state.status) && (
            <button type="button" disabled={pending} onClick={() => void send("stop")}>
              {t("Stop task", "Parar tarefa")}
            </button>
          )}
          {issue && (
            <div role="alert">
              {t(
                "Status unavailable. Check the private chat before starting another task.",
                "Status indisponível. Confira a conversa privada antes de iniciar outra tarefa.",
              )}
              {!expired && (
                <button type="button" disabled={pending} onClick={() => void send(state ? "progress" : "delegate")}>
                  {t("Retry safely", "Tentar novamente")}
                </button>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
