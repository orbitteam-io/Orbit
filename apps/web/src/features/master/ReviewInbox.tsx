import { useCallback, useEffect, useState } from "react";
import { pilotRequest } from "./request";

type Inbox = {
  sources: { id: string; name: string; event: string; ready: boolean }[];
  config: { ids: string[]; prefix: string; limit: number; paused: boolean; cursor: string } | null;
  version: number;
  waiting: boolean;
  matched: number;
  more: boolean;
  pending: { id: string; at: string; routineId: string }[];
};
export function ReviewInbox({ orgId, pt }: { orgId: string; pt: boolean }) {
  const [state, setState] = useState<Inbox>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [last, setLast] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [prefix, setPrefix] = useState("");
  const [limit, setLimit] = useState(20);
  const applyResponse = useCallback((data: Inbox) => {
    setState(data);
    setIds(data.config?.ids ?? []);
    setPrefix(data.config?.prefix ?? "");
    setLimit(data.config?.limit ?? 20);
  }, []);
  useEffect(() => {
    const c = new AbortController();
    pilotRequest<Inbox>(orgId, "growth/inbox", { type: "status" }, c.signal)
      .then((data) => {
        if (!c.signal.aborted) applyResponse(data);
      })
      .catch(() => {
        if (!c.signal.aborted) setFailed(true);
      });
    return () => c.abort();
  }, [orgId, applyResponse]);
  const command = async (type: string, id?: string) => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const data = await pilotRequest<Inbox>(orgId, "growth/inbox", {
        type,
        ...(type === "dismiss" ? { id } : type === "status" ? {} : { version: state?.version }),
        ...(type === "configure" ? { ids, prefix, limit } : {}),
      });
      applyResponse(data);
      setLast(type);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const config = state?.config;
  return (
    <details className="og-inbox">
      <summary>{pt ? "Combinar gatilhos para revisão" : "Combine triggers for review"}</summary>
      <div className="og-review">
        <p>
          {pt
            ? "Selecione até oito rotinas suas de e-mail ou webhook assinado. As rotinas originais continuam independentes. A fila reúne resultados concluídos quando você atualiza e não dispara uma segunda execução."
            : "Select up to eight of your email or signed webhook routines. Original routines keep running independently. Refresh to group completed results without starting another run."}
        </p>
        <p>
          {pt
            ? "Chave comum no início do assunto ou no campo JSON do webhook"
            : "Match the start of the subject line or the webhook JSON field"}
        </p>
        <code>[orbit:DEMO-42] · orbit_object_id = DEMO-42</code>
        {failed && (
          <p role="alert">
            {pt ? "Não foi possível atualizar. " : "Update failed. "}
            <button type="button" onClick={() => command("status")}>
              {pt ? "Recarregar" : "Reload"}
            </button>
          </p>
        )}
        {state && (
          <>
            {!state.sources.length && (
              <p>
                {pt ? "Crie uma rotina compatível para começar." : "Create an eligible routine to begin."}{" "}
                <a href={`/org/${orgId}/routines`}>{pt ? "Abrir rotinas" : "Open routines"}</a>
              </p>
            )}
            {state.sources.map((s) => (
              <label key={s.id}>
                <input
                  type="checkbox"
                  checked={ids.includes(s.id)}
                  disabled={busy || (!ids.includes(s.id) && ids.length >= 8)}
                  onChange={(e) => setIds(e.target.checked ? [...ids, s.id] : ids.filter((id) => id !== s.id))}
                />
                {s.name} · {s.event}
                {!s.ready && (pt ? " · Verifique permissões e conexão" : " · Check access and connection")}
              </label>
            ))}
            {state.sources.length > 0 && (
              <footer>
                <label>
                  {pt ? "Prefixo" : "Prefix"}
                  <input
                    value={prefix}
                    maxLength={24}
                    onChange={(e) => setPrefix(e.target.value.replace(/[^a-zA-Z0-9_-]/g, ""))}
                  />
                </label>
                <label>
                  {pt ? "Limite por lote" : "Batch limit"}
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                  />
                </label>
                <button
                  type="button"
                  disabled={busy || !ids.length || !Number.isInteger(limit) || limit < 1 || limit > 50}
                  onClick={() => command("configure")}
                >
                  {pt ? "Salvar pausada" : "Save paused"}
                </button>
              </footer>
            )}
            {config && (
              <>
                <p>
                  {config.paused
                    ? pt
                      ? "Fila pausada. Retomar inclui somente novos eventos."
                      : "Paused. Resume includes new events only."
                    : (pt ? "Acompanhando desde " : "Monitoring since ") + new Date(config.cursor).toLocaleString()}
                </p>
                {state.waiting && (
                  <p role="status">
                    {pt
                      ? "Uma fonte está indisponível. Reconecte e retome sem importar o histórico."
                      : "One source is unavailable. Reconnect and resume without history."}
                  </p>
                )}
                <footer>
                  <button
                    type="button"
                    disabled={busy || (config.paused && state.waiting)}
                    onClick={() => command(config.paused ? "resume" : "pause")}
                  >
                    {config.paused ? (pt ? "Retomar" : "Resume") : pt ? "Pausar" : "Pause"}
                  </button>
                  {!config.paused && (
                    <>
                      <button type="button" disabled={busy} onClick={() => command("check")}>
                        {pt ? "Testar filtro" : "Test filter"}
                      </button>
                      <button type="button" disabled={busy} onClick={() => command("collect")}>
                        {pt ? "Atualizar fila" : "Refresh queue"}
                      </button>
                    </>
                  )}
                </footer>
              </>
            )}
            {["collect", "check"].includes(last) && !state.waiting && (
              <p role="status">
                {last === "collect"
                  ? pt
                    ? "Novos registros"
                    : "New records"
                  : pt
                    ? "Chaves encontradas"
                    : "Matching keys"}{" "}
                · {state.matched} {state.more && (pt ? " · Há mais resultados" : " · More results available")}
              </p>
            )}
            {state.pending.map((item) => (
              <footer key={item.id}>
                <span>
                  <a href={`/org/${encodeURIComponent(orgId)}/routines?open=${encodeURIComponent(item.routineId)}`}>
                    {state.sources.find((s) => s.id === item.routineId)?.name}
                  </a>{" "}
                  · {item.id.slice(0, 10)} · {new Date(item.at).toLocaleString()}
                </span>
                <button type="button" disabled={busy} onClick={() => command("dismiss", item.id)}>
                  {pt ? "Conferido" : "Reviewed"}
                </button>
              </footer>
            ))}
          </>
        )}
      </div>
    </details>
  );
}
