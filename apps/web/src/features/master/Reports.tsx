import { productNames } from "@cyryx-orbit/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { pilotRequest } from "./request";

export type PilotRun = {
  id: string;
  agentId: string;
  handle: string;
  status: string;
  createdAt: string;
  elapsedMs: number | null;
  decisions: number;
  calls: number;
  partial: boolean;
  recordedUsd: number | null;
  unpriced: boolean;
};
type Data = {
  runs: PilotRun[];
  truncated: boolean;
  asOf: string;
  since: string;
  lessons: Record<"proposed" | "approved" | "reverted" | "rejected", number>;
};

export function usageStats(rows: PilotRun[]) {
  const times = rows.flatMap((r) => (r.elapsedMs === null ? [] : [r.elapsedMs])).sort((a, b) => a - b);
  const known = rows.flatMap((r) => (r.recordedUsd === null ? [] : [r.recordedUsd]));
  return {
    usd: known.length ? known.reduce((sum, n) => sum + n, 0) : null,
    median: times.length
      ? ((times[Math.floor(times.length / 2)] ?? 0) + (times[Math.floor((times.length - 1) / 2)] ?? 0)) / 2
      : null,
    decisions: rows.reduce((n, r) => n + r.decisions, 0),
    calls: rows.reduce((n, r) => n + r.calls, 0),
    incomplete: rows.some((r) => r.partial || r.unpriced || r.recordedUsd === null),
  };
}
export function usageCsv(rows: PilotRun[]) {
  const field = (value: unknown) => {
    const s = String(value ?? "");
    // Neutralize spreadsheet formula prefixes even after leading control characters.
    const prefix = /^[\s\p{Cc}]*[=+@-]/u.test(s) ? "'" : "";
    return '"' + prefix + s.replaceAll('"', '""') + '"';
  };
  return [
    "run_id,orbi_id,orbi,created_utc,state,elapsed_ms,model_calls,decisions,recorded_usd,incomplete",
    ...rows.map((r) =>
      [
        r.id,
        r.agentId,
        r.handle,
        r.createdAt,
        r.status,
        r.elapsedMs,
        r.calls,
        r.decisions,
        r.recordedUsd,
        r.partial || r.unpriced || r.recordedUsd === null,
      ]
        .map(field)
        .join(","),
    ),
  ].join("\r\n");
}
function download(rows: PilotRun[]) {
  const url = URL.createObjectURL(new Blob([usageCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "orbit-usage.csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Reports({ orgId, locale }: { orgId: string; locale: string }) {
  const pt = locale.startsWith("pt");
  const t = (en: string, br: string) => (pt ? br : en);
  const [days, setDays] = useState("7");
  const [agent, setAgent] = useState("");
  const [state, setState] = useState("");
  const query = useQuery({
    queryKey: ["pilot-usage", orgId, days, agent],
    queryFn: ({ signal }) =>
      pilotRequest<Data>(orgId, `reports?days=${days}${agent ? "&agentId=" + agent : ""}`, undefined, signal),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const report = query.data;
  const rows = report?.runs.filter((r) => !state || r.status === state) ?? [];
  const agents = new Map((report?.runs ?? []).map((r) => [r.agentId, r.handle]));
  const labels: Record<string, string> = pt
    ? {
        running: "Em andamento",
        queued: "Na fila",
        waiting_approval: "Aprovação pendente",
        waiting_input: "Aguardando dados",
        done: "Concluída",
        failed: "Falhou",
        canceled: "Cancelada",
      }
    : {};
  const stats = usageStats(rows);
  const usd = (v: number | null) =>
    v === null ? "—" : v.toLocaleString(locale, { style: "currency", currency: "USD", maximumFractionDigits: 6 });
  const time = (ms: number | null) =>
    ms === null ? "—" : (ms / 1000).toLocaleString(locale, { maximumFractionDigits: 2 }) + " s";
  const title = t("Run history", "Histórico de execuções");
  return (
    <section className="orbit-report" aria-label={title}>
      <h2>{title}</h2>
      <div className="orbit-report__controls">
        <select
          aria-label={t("Lookback", "Período")}
          value={days}
          onChange={(e) => {
            setDays(e.target.value);
            setState("");
            setAgent("");
          }}
        >
          {["1", "7", "14", "30"].map((d) => (
            <option key={d} value={d}>
              {d === "1" ? "24 h" : d + t(" days", " dias")}
            </option>
          ))}
        </select>
        <select
          aria-label={productNames.orbi}
          value={agent}
          onChange={(e) => {
            setAgent(e.target.value);
            setState("");
          }}
        >
          <option value="">{t("All Orbis", "Todos os Orbis")}</option>
          {[...agents].map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select aria-label={t("Status", "Situação")} value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">{t("All statuses", "Todas as situações")}</option>
          {[...new Set((report?.runs ?? []).map((r) => r.status))].map((k) => (
            <option key={k} value={k}>
              {labels[k] ?? k.replaceAll("_", " ")}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching}>
          {t("Refresh", "Atualizar")}
        </button>
        <button
          type="button"
          disabled={!rows.length || query.isError || query.isFetching}
          onClick={() => download(rows)}
        >
          {t("Export CSV", "Exportar CSV")}
        </button>
      </div>
      {query.isError ? (
        <p role="alert">
          {t("Could not load usage. Check your access.", "Não foi possível consultar o uso. Confira as permissões.")}
        </p>
      ) : !report ? (
        <p role="status">{t("Loading…", "Carregando…")}</p>
      ) : (
        <>
          <dl className="orbit-report__stats">
            {[
              [t("Runs", "Execuções"), rows.length],
              [t("Median duration", "Duração mediana"), time(stats.median)],
              [t("Model calls", "Chamadas ao modelo"), stats.calls],
              [t("Human decisions", "Decisões humanas"), stats.decisions],
              [t("Recorded cost", "Custo registrado"), usd(stats.usd)],
            ].map(([name, value]) => (
              <div key={name}>
                <dt>{name}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          <small>
            {t(
              "Model usage recorded for these runs only. External services, subscriptions and calls outside a run are excluded. A dash means unknown.",
              "Uso do modelo registrado nestas execuções. Serviços externos, assinaturas e chamadas avulsas ficam de fora. O traço indica valor desconhecido.",
            )}{" "}
            {stats.incomplete && t("Some records are incomplete.", "Há registros incompletos.")}
          </small>
          {report.truncated && (
            <small>
              {t(
                "Latest 200 runs only. Narrow the date range or select an Orbi.",
                "Apenas as 200 execuções mais recentes. Reduza o período ou escolha um Orbi.",
              )}
            </small>
          )}
          {rows.length ? (
            <div className="orbit-report__table">
              <table>
                <thead>
                  <tr>
                    {[
                      t("Started", "Início"),
                      productNames.orbi,
                      t("Run", "Execução"),
                      t("Status", "Situação"),
                      t("Duration", "Duração"),
                      t("Decisions", "Decisões"),
                      "USD",
                    ].map((label) => (
                      <th key={label} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id}>
                      <td>{new Date(r.createdAt).toLocaleString(locale)}</td>
                      <td>{r.handle}</td>
                      <td title={r.id}>{r.id.slice(-8)}</td>
                      <td>{labels[r.status] ?? r.status.replaceAll("_", " ")}</td>
                      <td>{time(r.elapsedMs)}</td>
                      <td>{r.decisions}</td>
                      <td>
                        {usd(r.recordedUsd)}
                        {r.recordedUsd !== null && (r.partial || r.unpriced) ? " *" : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>{t("No runs match these filters.", "Nenhuma execução corresponde aos filtros.")}</p>
          )}
          <h3>{t("Team rules created in this period", "Regras da equipe criadas no período")}</h3>
          <small>
            {t(
              "Current decisions, independent of run status.",
              "Decisões atuais, independentemente da situação das execuções.",
            )}
          </small>
          <p>
            {report.lessons.proposed} {t("pending", "pendentes")} · {report.lessons.approved}{" "}
            {t("approved", "aprovadas")} · {report.lessons.rejected} {t("rejected", "recusadas")} ·{" "}
            {report.lessons.reverted} {t("reverted", "revertidas")}
          </p>
        </>
      )}
    </section>
  );
}
