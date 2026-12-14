import { useEffect, useState } from "react";
import { pilotRequest } from "./request";
import "./governance.css";

type Item = { name: string; ref: string; version: number; reports: number; withdrawn: boolean };
type Controls = {
  at: string;
  restricted: boolean;
  providers: string[] | null;
  taskLimitCents: number | null;
  heldTasks: number;
  heldUsd: number;
  privateProfile: boolean;
  monitor: boolean;
  events: { action: string; count: number }[];
  recent: { id: string; action: string; at: string }[];
  templates: Item[];
};
type Signals = {
  providers: string[];
  events: { id: string; provider: string; kind: string; reference: string; occurredAt: string; receivedAt: string }[];
};

export function Governance({ orgId, locale }: { orgId: string; locale: string }) {
  const pt = locale.startsWith("pt");
  const t = (en: string, br: string) => (pt ? br : en);
  const [version, reload] = useState(0);
  const [data, setData] = useState<Controls>();
  const [signals, setSignals] = useState<Signals>();
  const [loadError, setLoadError] = useState(false);
  const [signalError, setSignalError] = useState(false);
  const [review, setReview] = useState<Item | "export">();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const refresh = () => {
    setReview(undefined);
    setData(undefined);
    setSignals(undefined);
    reload((x) => x + 1);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: version triggers a fresh read on explicit refresh or a decision.
  useEffect(() => {
    const a = new AbortController();
    setLoadError(false);
    setSignalError(false);
    pilotRequest<Controls>(orgId, "governance", undefined, a.signal)
      .then(async (x) => {
        if (a.signal.aborted) return;
        setData(x);
        if (x.monitor)
          try {
            const y = await pilotRequest<Signals>(orgId, "monitor", undefined, a.signal);
            if (!a.signal.aborted) setSignals(y);
          } catch {
            if (!a.signal.aborted) setSignalError(true);
          }
      })
      .catch(() => {
        if (!a.signal.aborted) setLoadError(true);
      });
    return () => a.abort();
  }, [orgId, version]);
  const stamp = (date: string) => new Date(date).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
  const amount = (value: number) =>
    new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 6 }).format(value);
  const choose = (item: Item | "export") => {
    setReview(item);
    setMessage("");
  };
  const approve = async () => {
    if (!review || busy) return;
    setBusy(true);
    try {
      if (review === "export") {
        const payload = await pilotRequest(orgId, "governance", { op: "export", format: "otlp-json", reviewed: true });
        const url = URL.createObjectURL(new Blob([JSON.stringify(payload)], { type: "application/json" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = "Orbit-OTLP.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setMessage(t("Export prepared.", "Exportação preparada."));
      } else {
        await pilotRequest(orgId, "governance", {
          op: review.withdrawn ? "restore" : "withdraw",
          ref: review.ref,
          version: review.version,
          reviewed: true,
        });
        setMessage(
          t(
            "Catalogue updated. Previous approvals expired.",
            "Catálogo atualizado. As aprovações anteriores expiraram.",
          ),
        );
      }
    } catch {
      setMessage(
        t(
          "Check current permissions and version before retrying.",
          "Confira as permissões e a versão atual antes de tentar outra vez.",
        ),
      );
    } finally {
      setBusy(false);
      refresh();
    }
  };
  const actions: Record<string, string> = {
    "catalogue.withdraw": t("Template withdrawn", "Modelo retirado"),
    "catalogue.restore": t("Template restored", "Modelo restaurado"),
    "governance.export": t("Activity totals exported", "Totais de atividade exportados"),
    "gateway.provider_denied": t("Provider blocked", "Provedor bloqueado"),
  };
  return (
    <section className="op-controls">
      <header>
        <div>
          <h2>{t("Workspace controls", "Controles do workspace")}</h2>
          <small>{data ? stamp(data.at) : " "}</small>
        </div>
        <button type="button" disabled={busy} onClick={refresh}>
          {t("Refresh", "Atualizar")}
        </button>
      </header>
      {message && <p role="status">{message}</p>}
      {loadError ? (
        <p role="alert">
          {t(
            "Could not read these settings. Check administrator access.",
            "Não foi possível consultar os controles. Verifique o acesso administrativo.",
          )}
        </p>
      ) : !data ? (
        <p role="status">{t("Loading…", "Carregando…")}</p>
      ) : (
        <>
          <dl className="op-facts">
            <div>
              <dt>{t("Pilot access", "Acesso ao piloto")}</dt>
              <dd>
                {data.restricted
                  ? t("Selected workspaces", "Workspaces selecionados")
                  : t("All workspaces", "Todos os workspaces")}
              </dd>
            </div>
            <div>
              <dt>{t("Model limit per task", "Limite de IA por tarefa")}</dt>
              <dd>{data.taskLimitCents === null ? t("Not set", "Não definido") : amount(data.taskLimitCents / 100)}</dd>
            </div>
            <div>
              <dt>{t("Reserved for pending calls", "Saldo reservado")}</dt>
              <dd>
                {amount(data.heldUsd)} · {data.heldTasks} {t("tasks", "tarefas")}
              </dd>
            </div>
            <div>
              <dt>{t("Allowed model providers", "Provedores de IA permitidos")}</dt>
              <dd>
                {data.providers === null
                  ? t("Server defaults", "Padrão do servidor")
                  : data.providers.join(", ") || t("None", "Nenhum")}
              </dd>
            </div>
          </dl>
          {data.heldTasks > 0 && (
            <p>
              {t(
                "This amount is reserved, not an invoice. Reconcile uncertain calls before releasing funds.",
                "O saldo inclui chamadas pendentes. Confira o consumo registrado pelo provedor antes de liberar valores.",
              )}
            </p>
          )}
          {data.privateProfile && (
            <p>
              {t(
                "Private profile blocks remote Lens requests and channel ingestion.",
                "O perfil privado bloqueia consultas remotas do Lens e a entrada de canais.",
              )}
            </p>
          )}
          {data.templates.length > 0 && (
            <section>
              <h3>{t("Template review", "Revisão dos modelos")}</h3>
              <p>
                {t(
                  "Report counts cover the past seven days. Withdrawal stops new installations in this workspace. Existing copies remain unchanged.",
                  "As denúncias cobrem os últimos sete dias. A retirada bloqueia novas instalações neste workspace e preserva as cópias existentes.",
                )}
              </p>
              {data.templates.map((item) => (
                <div key={item.ref} className="op-template">
                  <div>
                    <strong>{item.name}</strong>
                    <small>
                      {item.reports} {t("reports", "denúncias")} ·{" "}
                      {item.withdrawn ? t("Withdrawn", "Retirado") : t("Available", "Disponível")}
                    </small>
                  </div>
                  <button type="button" disabled={!!review || busy} onClick={() => choose(item)}>
                    {item.withdrawn ? t("Restore", "Restaurar") : t("Withdraw", "Retirar")}
                  </button>
                </div>
              ))}
            </section>
          )}
          {review && (
            <section className="op-approval" aria-label={t("Review", "Conferência")}>
              <h3>
                {review === "export" ? t("Download activity totals?", "Baixar totais de atividade?") : review.name}
              </h3>
              <p>
                {review === "export"
                  ? t(
                      "Only event types and counts for the past week are included. No IDs, names or content are sent.",
                      "O arquivo contém tipos e contagens de eventos da semana. Não inclui nomes, identificadores ou conteúdo.",
                    )
                  : review.withdrawn
                    ? t(
                        "Restore this version to the catalogue. A new installation review will be required.",
                        "Restaurar esta versão no catálogo. Uma nova instalação exigirá outra revisão.",
                      )
                    : t(
                        "Withdraw this version from the catalogue and invalidate outstanding approvals.",
                        "Retirar esta versão do catálogo e invalidar as aprovações pendentes.",
                      )}
              </p>
              <div>
                <button type="button" disabled={busy} onClick={() => setReview(undefined)}>
                  {t("Cancel", "Cancelar")}
                </button>
                <button className="op-confirm" type="button" disabled={busy} onClick={() => void approve()}>
                  {t("Confirm", "Confirmar")}
                </button>
              </div>
            </section>
          )}
          {data.monitor && (
            <section>
              <h3>{t("Monitored events", "Eventos monitorados")}</h3>
              {signalError ? (
                <p role="alert">{t("Events unavailable.", "Eventos indisponíveis.")}</p>
              ) : signals ? (
                <>
                  <p>
                    {signals.providers.join(" · ") || t("No verified installations.", "Nenhuma instalação verificada.")}
                  </p>
                  {signals.events.map((x) => (
                    <div key={x.id} className="op-template">
                      <div>
                        <strong>
                          {x.provider} · {x.kind}
                        </strong>
                        <small>{x.reference}</small>
                      </div>
                      <time dateTime={x.occurredAt}>{stamp(x.occurredAt)}</time>
                    </div>
                  ))}
                </>
              ) : (
                <p>{t("Loading…", "Carregando…")}</p>
              )}
            </section>
          )}
          <section>
            <header>
              <h3>{t("Activity · 7 days", "Atividade · 7 dias")}</h3>
              <button disabled={!!review || busy} type="button" onClick={() => choose("export")}>
                {t("Export OTLP", "Exportar OTLP")}
              </button>
            </header>
            {data.events.length ? (
              <dl className="op-events">
                {data.events.map((x) => (
                  <div key={x.action}>
                    <dt>{actions[x.action] ?? x.action}</dt>
                    <dd>{x.count}</dd>
                  </div>
                ))}
              </dl>
            ) : (
              <p>{t("No recorded activity in this period.", "Nenhuma atividade registrada no período.")}</p>
            )}
          </section>
          {data.recent.length > 0 && (
            <section>
              <h3>{t("Recent decisions", "Decisões recentes")}</h3>
              {data.recent.map((x) => (
                <div className="op-template" key={x.id}>
                  <span>{actions[x.action] ?? x.action}</span>
                  <time dateTime={x.at}>{stamp(x.at)}</time>
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </section>
  );
}
