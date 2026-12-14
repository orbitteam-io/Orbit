import { type FormEvent, useState } from "react";
import { pilotRequest } from "./request";

type Text = (en: string, pt: string) => string;
type HandOff = {
  onBrief?: (text: string) => void;
  orgId: string;
  agentId: string;
  agent: string;
  words: Text;
  busy: boolean;
  origin?: "meeting" | "dining" | "team";
  documentText?: string;
};
type Fields = { objective: string; next: string; due: string; content: string };
const blank: Fields = { objective: "", next: "", due: "", content: "" };

// The caller supplies no meeting text, title, link, audience list or transcript fingerprint.
// Only a separate, explicitly reviewed brief goes through the team's own write gate.
export function MeetingBrief({
  onBrief,
  documentText,
  orgId,
  agentId,
  agent,
  words: t,
  busy,
  origin = "meeting",
}: HandOff) {
  const [state, setState] = useState<"closed" | "editing" | "checking" | "review" | "created" | "saving">("closed");
  const [draft, setDraft] = useState(blank);
  const [error, setError] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const path = `team/${agentId}`;
  if (state === "created")
    return (
      <output>
        {t("Work created for", "Trabalho criado para")} {agent} · {id.slice(0, 8)}
      </output>
    );
  if (state === "closed")
    return (
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          if (documentText) setDraft({ ...blank, content: documentText });
          setState("editing");
        }}
      >
        {origin === "team"
          ? t("Prepare versioned team document", "Preparar documento com histórico")
          : t("Prepare a separate team brief", "Preparar um briefing separado para a equipe")}
      </button>
    );
  const labels = {
    objective: t("Title", "Título"),
    content: t("Approved excerpt", "Trecho autorizado"),
    next: t("Next step", "Próximo passo"),
    due: t("Due date", "Prazo"),
  };
  const source =
    origin === "team"
      ? t("Reviewed Orbi contributions", "Contribuições revisadas dos Orbis")
      : origin === "dining"
        ? t("Reviewed simulated dinner brief", "Briefing revisado de jantar simulado")
        : t("Reviewed meeting brief", "Briefing de reunião revisado");
  const keys = ["objective", "content", "next", "due"] as const;
  async function review(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    setState("checking");
    try {
      const board = await pilotRequest<{ rights: { write: boolean } }>(orgId, path);
      if (!board.rights.write) throw new Error();
      setState("review");
    } catch {
      setError(
        t(
          "You need permission to create work with this Orbi.",
          "Você precisa de permissão para criar trabalho com este Orbi.",
        ),
      );
      setState("editing");
    }
  }
  async function publish() {
    setError("");
    setState("saving");
    try {
      await pilotRequest(orgId, path, {
        op: "create",
        id,
        fields: {
          ...draft,
          agreement: "",
          source,
          pending: "",
          format: "text",
          notes: "",
          variants: [],
          restricted: [],
        },
      });
      setState("created");
    } catch (e) {
      const status = (e as { status?: number }).status;
      setError(
        status === 400
          ? t("Remove links, credentials and hidden characters.", "Remova links, credenciais e caracteres invisíveis.")
          : t(
              "Check the team board before retrying. This attempt will reuse the same work ID.",
              "Confira o quadro da equipe antes de tentar novamente. O identificador do trabalho será mantido.",
            ),
      );
      setState("review");
    }
  }
  const edit = state === "editing" || state === "checking";
  return (
    <div className="om-import">
      <strong>
        {t("Team brief", "Briefing para a equipe")} · {agent}
      </strong>
      <p>
        {t(
          "Internal teammates with access to this Orbi can see the brief and its history. The private record stays separate.",
          "Os colegas internos com acesso a este Orbi podem ver o briefing e seu histórico. O registro privado permanece separado.",
        )}
      </p>
      {error && <p role="alert">{error}</p>}
      {edit ? (
        <form onSubmit={review}>
          <fieldset disabled={busy || state === "checking"}>
            {keys.map((k) => (
              <label key={k} htmlFor={`${id}-${k}`}>
                {labels[k]}
                {k === "content" || k === "next" ? (
                  <textarea
                    id={`${id}-${k}`}
                    required
                    rows={k === "next" ? 2 : 4}
                    maxLength={k === "next" ? 700 : 12000}
                    value={draft[k]}
                    onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                  />
                ) : (
                  <input
                    id={`${id}-${k}`}
                    type={k === "due" ? "date" : "text"}
                    required={k === "objective"}
                    maxLength={180}
                    value={draft[k]}
                    onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
                  />
                )}
              </label>
            ))}
            <div className="om-line">
              <button type="submit" disabled={!draft.content.trim() || !draft.next.trim() || !draft.objective.trim()}>
                {t("Review brief", "Conferir briefing")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setState("closed");
                  setDraft(blank);
                  setError("");
                }}
              >
                {t("Discard", "Descartar")}
              </button>
            </div>
          </fieldset>
        </form>
      ) : (
        <>
          <small>
            {source} · {id.slice(0, 8)}
          </small>
          {keys.map((k) =>
            draft[k] ? (
              <div key={k} className="om-copy">
                <strong>{labels[k]}</strong>
                <p>{draft[k]}</p>
              </div>
            ) : null,
          )}
          <div className="om-line">
            {onBrief && (
              <button
                type="button"
                disabled={busy || state === "saving" || keys.map((k) => draft[k]).join("\n").length > 7750}
                onClick={() =>
                  onBrief(
                    keys
                      .filter((k) => draft[k])
                      .map((k) => labels[k] + " — " + draft[k])
                      .join("\n"),
                  )
                }
              >
                {t("Review with Orbis", "Revisar com os Orbis")}
              </button>
            )}
            <button
              type="button"
              disabled={busy || state === "saving"}
              className="om-primary"
              onClick={() => void publish()}
            >
              {t("Create team work", "Criar trabalho para a equipe")}
            </button>
            <button
              type="button"
              disabled={busy || state === "saving"}
              onClick={() => {
                setState("editing");
                setError("");
              }}
            >
              {t("Edit", "Editar")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
