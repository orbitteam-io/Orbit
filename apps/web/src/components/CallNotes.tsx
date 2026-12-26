import { productNames } from "@cyryx-orbit/ui";
import { useEffect, useState } from "react";
import { type CallSession, callRequest } from "./call-session";

type Agent = { id: string; name: string; kind: "plan" | "api" };
type Recognition = {
  processLocally: boolean;
  lang: string;
  continuous: boolean;
  start: (track: MediaStreamTrack) => void;
  abort: () => void;
  onresult: (e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void;
  onend: () => void;
  onerror: () => void;
};
type RecognitionClass = {
  new (): Recognition;
  available?: (options: { langs: string[]; processLocally: boolean }) => Promise<string>;
};
export function CallNotes({
  url,
  pt,
  session,
  notes,
  write,
  append,
  mic,
}: {
  url: string;
  pt: boolean;
  session?: CallSession;
  notes: string;
  write: (v: string) => void;
  append: (v: string) => void;
  mic: boolean;
}) {
  const t = (a: string, b: string) => (pt ? b : a);
  const [agents, set] = useState<Agent[]>([]);
  const [selected, pick] = useState("");
  const [api, opt] = useState(false);
  const [question, ask] = useState("");
  const [failure, warn] = useState("");
  const [job, busy] = useState<AbortController>();
  const [summary, answer] = useState("");
  const [capturing, capture] = useState(false);
  const choices = agents.filter((a) => a.kind === (api ? "api" : "plan"));
  const agent = choices.find((a) => a.id === selected) ?? choices[0];
  useEffect(() => {
    const ctrl = new AbortController();
    callRequest<{ agents: Agent[] }>(url + "/assistants", undefined, ctrl.signal)
      .then((data) => set(data.agents))
      .catch(() => {
        if (!ctrl.signal.aborted) set([]);
      });
    return () => ctrl.abort();
  }, [url]);
  useEffect(() => () => job?.abort(), [job]);
  useEffect(() => {
    if (!session || !mic || !capturing) {
      capture(false);
      return;
    }
    let live = true;
    let rec: Recognition | undefined;
    const failed = () => {
      if (live) {
        capture(false);
        warn(
          pt
            ? "Instale o reconhecimento de voz local neste navegador ou digite as notas."
            : "Install local speech recognition in this browser or type your notes.",
        );
      }
    };
    const start = async () => {
      const w = window as unknown as {
        SpeechRecognition?: RecognitionClass;
        webkitSpeechRecognition?: RecognitionClass;
      };
      const Speech = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      const lang = pt ? "pt-BR" : "en-US";
      const track = session.local.getAudioTracks()[0];
      if (
        !Speech?.available ||
        !track ||
        (await Speech.available({ langs: [lang], processLocally: true })) !== "available"
      )
        return failed();
      if (!live) return;
      rec = new Speech();
      if (!("processLocally" in rec)) return failed();
      rec.processLocally = true;
      rec.lang = lang;
      rec.continuous = true;
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const result = e.results[i];
          if (live && track.enabled && result?.isFinal) {
            const text = result[0].transcript.trim().slice(0, 500);
            if (text) {
              append((pt ? "Eu" : "Me") + " · " + text);
              session.caption(text);
            }
          }
        }
      };
      rec.onend = () => {
        if (live) capture(false);
      };
      rec.onerror = failed;
      rec.start(track);
    };
    void start().catch(failed);
    return () => {
      live = false;
      rec?.abort();
    };
  }, [capturing, pt, session, append, mic]);
  async function submit() {
    if (!agent || job) return;
    const controller = new AbortController();
    busy(controller);
    warn("");
    answer("");
    try {
      const data = await callRequest<{ summary: string; tasks: string[] }>(
        url + "/recap",
        { text: notes.trim(), question, allowApi: api, agentId: agent.id, language: pt ? "pt" : "en" },
        controller.signal,
      );
      if (!controller.signal.aborted) answer([data.summary, ...data.tasks.map((s) => "• " + s)].join("\n"));
    } catch {
      if (!controller.signal.aborted)
        warn(
          t(
            "Could not summarize. Check access and usage limits.",
            "Não foi possível resumir. Verifique acesso e limites.",
          ),
        );
    } finally {
      busy(undefined);
    }
  }
  return (
    <details className="orbit-call-notes">
      <summary>
        {t("Notes and action items", "Notas e tarefas")} · {notes.length}/6000
      </summary>
      {session && (
        <>
          <p>
            {t(
              "Live captions share only your own words with current participants. Audio is never recorded.",
              "As legendas ao vivo compartilham só suas falas com os participantes atuais. O áudio não é gravado.",
            )}
          </p>
          <button
            type="button"
            disabled={!mic}
            aria-pressed={capturing}
            onClick={() => {
              warn("");
              capture(!capturing);
            }}
          >
            {capturing
              ? t("Stop sharing captions", "Parar legendas")
              : t("Share my local captions", "Compartilhar minhas legendas locais")}
          </button>
        </>
      )}
      <textarea
        rows={5}
        aria-label={t("Meeting notes", "Notas da reunião")}
        value={notes}
        maxLength={6000}
        onChange={(e) => write(e.target.value)}
        placeholder={t("Review captions or type notes…", "Revise as legendas ou escreva notas…")}
      />
      {agents.some((a) => a.kind === "api") && (
        <label>
          <input
            type="checkbox"
            disabled={!!job}
            checked={api}
            onChange={(e) => {
              opt(e.target.checked);
              pick("");
            }}
          />
          {t("Use a paid API", "Usar API paga")}
        </label>
      )}
      {agent ? (
        <>
          <select
            disabled={!!job}
            value={agent.id}
            aria-label={productNames.orbi}
            onChange={(e) => pick(e.target.value)}
          >
            {choices.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.kind === "plan" ? t("Plan", "Plano") : "API"}
              </option>
            ))}
          </select>
          <input
            value={question}
            maxLength={500}
            onChange={(e) => ask(e.target.value)}
            placeholder={t("Optional question for the Orbi", "Pergunta opcional para o Orbi")}
          />
          <p>
            {t(
              "Only send notes you have permission to share. The response stays here.",
              "Envie apenas notas que você tem permissão para compartilhar. A resposta fica aqui.",
            )}
          </p>
          {job ? (
            <button type="button" onClick={() => job.abort()}>
              {t("Cancel", "Cancelar")}
            </button>
          ) : (
            <button type="button" onClick={submit} disabled={!notes.trim()}>
              {question ? t("Ask Orbi", "Perguntar ao Orbi") : t("Generate minutes", "Gerar ata")}
            </button>
          )}
        </>
      ) : (
        <p>
          {t("No eligible Orbi on this plan in the conversation.", "Nenhum Orbi elegível pelo plano nesta conversa.")}
        </p>
      )}
      {failure && <p role="alert">{failure}</p>}
      {summary && <p className="orbit-call-summary">{summary}</p>}
      {(summary || notes) && (
        <button
          type="button"
          onClick={() =>
            navigator.clipboard.writeText(summary || notes).catch(() => warn(t("Copy failed", "Falha ao copiar")))
          }
        >
          {t("Copy", "Copiar")}
        </button>
      )}
    </details>
  );
}
