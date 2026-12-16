import { Icon } from "@cyryx-orbit/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { type CallRecord, type CallScope, type CallTurn, callRecord, recordKey } from "@/lib/orbi-call-records";
import { AgentAvatar } from "./AgentAvatar";
import { OrbiCallButton } from "./OrbiCallHost";
import "./orbi-call-record.css";

function elapsed(start: string, end: string) {
  const seconds = Math.max(0, Math.floor((Date.parse(end) - Date.parse(start)) / 1000));
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}

function faces(call: CallRecord) {
  return (
    <span className="ocr-faces" aria-hidden="true">
      {call.participants.slice(0, 3).map((p) => (
        <AgentAvatar key={p.agentId} agentId={p.agentId} name={p.name} size="sm" state="idle" />
      ))}
    </span>
  );
}

export function OrbiCallRecord({ call, scope }: { call: CallRecord; scope: CallScope }) {
  const { i18n } = useTranslation();
  const pt = i18n.language.startsWith("pt");
  const t = (en: string, br: string) => (pt ? br : en);
  const [open, show] = useState(false);
  const title = t("Call with ", "Chamada com ") + call.participants.map((p) => p.name).join(", ");
  const duration = elapsed(call.startedAt, call.endedAt);
  const date = new Date(call.startedAt).toLocaleString(i18n.language, { dateStyle: "short", timeStyle: "short" });
  return (
    <div className="ocr-row">
      <button type="button" className="ocr-open" onClick={() => show(true)} aria-haspopup="dialog">
        {faces(call)}
        <span className="ocr-info">
          <strong>{title}</strong>
          <small>
            {date} · {t("Only you", "Só você")}
          </small>
        </span>
        <span className="ocr-time">{duration}</span>
      </button>
      {open &&
        createPortal(
          <CallDetails
            call={call}
            scope={scope}
            title={title}
            duration={duration}
            date={date}
            close={() => show(false)}
          />,
          document.body,
        )}
    </div>
  );
}

function CallDetails({
  call,
  scope,
  title,
  duration,
  date,
  close,
}: {
  call: CallRecord;
  scope: CallScope;
  title: string;
  duration: string;
  date: string;
  close: () => void;
}) {
  const { i18n } = useTranslation();
  const t = (en: string, br: string) => (i18n.language.startsWith("pt") ? br : en);
  const dialog = useRef<HTMLDialogElement>(null);
  const [confirm, ask] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState(false);
  const client = useQueryClient();
  const key = recordKey(scope);
  const detail = useQuery({
    queryKey: [...key, call.id],
    queryFn: ({ signal }) =>
      callRecord<{ call: CallRecord; turns: CallTurn[] }>(scope, { op: "read", id: call.id }, signal),
    gcTime: 0,
    retry: false,
    // A reply claimed before hangup may settle shortly after the interrupted state.
    refetchInterval: (query) =>
      !query.state.error &&
      Date.now() - Date.parse(call.endedAt) < 120000 &&
      query.state.data?.turns.some((r) => r.status !== "answered")
        ? 3000
        : false,
  });
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  const grouped = new Map<string, CallTurn[]>();
  for (const row of detail.data?.turns ?? []) {
    const group = grouped.get(row.turnId) ?? [];
    group.push(row);
    grouped.set(row.turnId, group);
  }
  async function remove() {
    setBusy(true);
    warn(false);
    try {
      await callRecord(scope, { op: "delete", id: call.id });
      await client.invalidateQueries({ queryKey: key, exact: true });
      close();
    } catch {
      warn(true);
      setBusy(false);
    }
  }
  return (
    <dialog ref={dialog} className="ocr-detail" aria-label={title} onCancel={close}>
      <header>
        {faces(call)}
        <button type="button" aria-label={t("Close", "Fechar")} onClick={close}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <h2>{title}</h2>
      <p>
        {date} · {duration} · {t("Only you", "Só você")}
      </p>
      {detail.isLoading ? (
        <p role="status">{t("Loading spoken turns…", "Carregando falas…")}</p>
      ) : detail.isError ? (
        <button type="button" onClick={() => void detail.refetch()}>
          {t("Retry loading call", "Tentar carregar a chamada")}
        </button>
      ) : (
        <div className="ocr-transcript">
          {!grouped.size && (
            <p>
              {t(
                "No spoken turns. Typed messages aren’t saved in this record.",
                "Nenhuma fala. Mensagens digitadas não entram neste histórico.",
              )}
            </p>
          )}
          {[...grouped].map(([id, turns]) => (
            <section key={id}>
              <strong>
                {t("You", "Você")} <time>{elapsed(call.startedAt, turns[0]?.createdAt ?? call.startedAt)}</time>
              </strong>
              <p>{turns[0]?.question}</p>
              {turns.map((row) => {
                const member = call.participants.find((p) => p.agentId === row.agentId);
                return (
                  <div key={row.agentId}>
                    <strong>{member?.name ?? "Orbi"}</strong>
                    <p>
                      {row.answer ??
                        (row.status === "pending"
                          ? t("Waiting for a reply…", "Aguardando resposta…")
                          : t("Interrupted", "Interrompida"))}
                    </p>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      )}
      {error && <p role="alert">{t("Could not delete this record.", "Não foi possível excluir o registro.")}</p>}
      <footer>
        {confirm ? (
          <>
            <span>{t("Delete this call and its transcript?", "Excluir a chamada e a transcrição?")}</span>
            <button type="button" disabled={busy} onClick={() => ask(false)}>
              {t("Cancel", "Cancelar")}
            </button>
            <button type="button" disabled={busy} className="ocr-delete" onClick={() => void remove()}>
              {t("Delete", "Excluir")}
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => ask(true)}>
              {t("Delete record", "Excluir registro")}
            </button>
            <OrbiCallButton
              channelId={scope.channelId}
              ids={call.participants.map((p) => p.agentId)}
              name={title}
              onOpen={close}
            />
          </>
        )}
      </footer>
    </dialog>
  );
}
