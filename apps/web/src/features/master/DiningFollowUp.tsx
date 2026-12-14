import { useState } from "react";
import { MeetingBrief } from "./MeetingBrief";
import { pilotRequest } from "./request";

type Agent = { id: string; name: string; role: string; audience: "everyone" | "people" | "owner" };

// Never accept the source receipt, guest or Lens text. The team board receives only a new, human-written brief.
export function DiningFollowUp({
  onBrief,
  orgId,
  pt,
  busy,
}: {
  onBrief?: (text: string) => void;
  orgId: string;
  pt: boolean;
  busy: boolean;
}) {
  const t = (en: string, br: string) => (pt ? br : en);
  const [agents, setAgents] = useState<Agent[]>();
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  async function open() {
    setLoading(true);
    setFailed(false);
    try {
      const data = await pilotRequest<{ agents: Agent[] }>(orgId, "team");
      setAgents(data.agents);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }
  const agent = agents?.find((a) => a.id === selected);
  const scope = {
    everyone: t("Workspace", "Workspace"),
    people: t("Selected people", "Pessoas selecionadas"),
    owner: t("Owner only", "Somente titular"),
  };
  return (
    <div className="od-team">
      {agents ? (
        <>
          <p>
            {t(
              "Write a separate brief for a team Orbi. The receipt, time and guest information stay private. Leave personal details out.",
              "Escreva um briefing separado para um Orbi da equipe. O recibo, horário e titular permanecem privados. Omita dados pessoais.",
            )}
          </p>
          <label>
            {t("Destination Orbi", "Orbi de destino")}
            <select value={selected} disabled={busy} onChange={(e) => setSelected(e.target.value)}>
              <option value="">
                {agents.length
                  ? t("Choose an Orbi", "Escolha um Orbi")
                  : t("No Orbi available", "Nenhum Orbi disponível")}
              </option>
              {agents.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.role} · {scope[a.audience]}
                </option>
              ))}
            </select>
          </label>
          {agent && (
            <MeetingBrief
              onBrief={onBrief}
              key={agent.id}
              orgId={orgId}
              agentId={agent.id}
              agent={agent.name}
              words={t}
              busy={busy}
              origin="dining"
            />
          )}
        </>
      ) : (
        <>
          <button type="button" disabled={busy || loading} onClick={() => void open()}>
            {loading ? t("Loading…", "Carregando…") : t("Plan a team follow-up", "Planejar acompanhamento em equipe")}
          </button>
          {failed && (
            <p role="alert">
              {t(
                "Unable to list team Orbis. Try again.",
                "Não foi possível listar os Orbis da equipe. Tente novamente.",
              )}
            </p>
          )}
        </>
      )}
    </div>
  );
}
