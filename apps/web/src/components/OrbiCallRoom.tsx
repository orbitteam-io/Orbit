import { newClientId } from "@cyryx-orbit/client";
import { Icon } from "@cyryx-orbit/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { type Caller, type Line, recent, reply, responders } from "@/lib/orbi-call";
import { listenForTurn, speakTurn } from "@/lib/orbi-call-audio";
import { useCallSession } from "@/lib/orbi-call-records";
import { AgentAvatar } from "./AgentAvatar";
import { OrbiPushToTalk } from "./OrbiPushToTalk";
import { useOrg } from "./org-context";
import "./orbi-call.css";

import { useSharedVoice } from "./SharedVoice";

type Props = {
  channel?: boolean;
  orgId: string;
  channelId: string;
  ids: string[];
  name: string;
  compact: boolean;
  onShared?: (value: boolean) => void;
  minimize: (value: boolean) => void;
  close: () => void;
};
type Phase = "setup" | "ready" | "thinking" | "speaking" | "ended";

function Timer({ start }: { start: number }) {
  const [seconds, set] = useState(0);
  useEffect(() => {
    const update = () => set(Math.floor((Date.now() - start) / 1000));
    update();
    const tick = setInterval(update, 1000);
    return () => clearInterval(tick);
  }, [start]);
  return (
    <time>
      {String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}
    </time>
  );
}

export default function OrbiCallRoom({
  orgId,
  channel,
  channelId,
  ids,
  name,
  compact,
  minimize,
  close,
  onShared,
}: Props) {
  const { i18n } = useTranslation();
  const [lang] = useState<"pt" | "en">(() => (i18n.language.startsWith("pt") ? "pt" : "en"));
  const t = useCallback((en: string, pt: string) => (lang === "pt" ? pt : en), [lang]);
  const path = "/api/app/organizations/" + encodeURIComponent(orgId) + "/lens";
  const [options, load] = useState<Caller[]>();
  const [retry, refresh] = useState(0);
  const [members, select] = useState<Caller[]>([]);
  const [phase, setPhase] = useState<Phase>("setup");
  const [fallback, choose] = useState("");
  const [speaker, setSpeaker] = useState<Caller>();
  const [shared, share] = useState(false);
  const [muted, mute] = useState(false);
  const [quiet, silence] = useState(false);
  const [partial, display] = useState("");
  const [draft, write] = useState("");
  const [lines, update] = useState<Line[]>([]);
  const [notice, warn] = useState("");
  const [started, start] = useState(0);
  const [allowApi, allow] = useState(false);
  const [copied, copy] = useState(false);
  const current = useRef<AbortController | null>(null);
  const mic = useRef<(() => void) | null>(null);
  const skip = useRef<(() => void) | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const { me } = useOrg();
  const session = useCallSession({ orgId, channelId, userId: me.user.id }, () => {
    end();
    warn(t("Connection lost. The call has ended.", "Conexão perdida. A chamada terminou."));
  });
  const live = phase !== "setup" && phase !== "ended";
  useEffect(() => {
    if (!live || !shared) return;
    onShared?.(true);
    return () => onShared?.(false);
  }, [live, shared, onShared]);
  const voice = useSharedVoice({
    id: live && shared ? (session.active.current ?? undefined) : undefined,
    channelId,
    orgId,
    userId: me.user.id,
    muted,
    speakerId: speaker?.agentId,
    onError: () => {
      end();
      warn(
        t(
          "Channel audio could not connect. Check your microphone and rejoin.",
          "O áudio do canal não conectou. Confira o microfone e entre novamente.",
        ),
      );
    },
  });
  const busy = phase === "thinking" || phase === "speaking";
  const api = members.some((m) => m.billing === "api");
  const headline = members.map((m) => m.name).join(", ") || name;
  const status =
    phase === "thinking"
      ? t("Thinking", "Pensando")
      : phase === "speaking"
        ? t("Speaking", "Falando")
        : muted
          ? t("Mic off", "Microfone desligado")
          : t("Listening", "Ouvindo");

  useEffect(() => {
    if (retry) warn("");
    const ctrl = new AbortController();
    void fetch(path, { cache: "no-store", redirect: "error", signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const data = (await r.json()) as { agents: Caller[] };
        if (ctrl.signal.aborted) return;
        const valid = data.agents.filter((a) => a.agentId && a.target && (a.billing === "plan" || a.billing === "api"));
        const invited = valid.filter((a) => ids.includes(a.agentId));
        load([...invited, ...valid.filter((a) => !ids.includes(a.agentId))]);
        const initial = invited.filter((a) => a.billing === "plan").slice(0, 8);
        select(initial);
        choose(initial[0]?.target ?? "");
      })
      .catch(() => {
        if (!ctrl.signal.aborted)
          warn(t("Could not load connected Orbis.", "Não foi possível carregar os Orbis conectados."));
      });
    return () => ctrl.abort();
  }, [ids, path, retry, t]);

  function stop() {
    current.current?.abort();
    current.current = null;
    mic.current?.();
    mic.current = null;
    skip.current?.();
    skip.current = null;
    setSpeaker(undefined);
    display("");
  }
  function interrupt() {
    stop();
    setPhase("ready");
  }
  function end() {
    stop();
    session.finish();
    mute(true);
    warn("");
    setPhase("ended");
    minimize(false);
  }
  function toggleMic() {
    mic.current?.();
    mic.current = null;
    if (!busy) display("");
    warn("");
    mute(!muted);
  }
  useLayoutEffect(() => {
    const cancel = () => {
      current.current?.abort();
      current.current = null;
      mic.current?.();
      skip.current?.();
    };
    const hide = () => {
      if (document.visibilityState === "hidden") {
        cancel();
        mute(true);
        display("");
        setSpeaker(undefined);
        setPhase((p) => (p === "thinking" || p === "speaking" ? "ready" : p));
      }
    };
    const offline = () => {
      cancel();
      mute(true);
      display("");
      setSpeaker(undefined);
      setPhase((p) => (p === "thinking" || p === "speaking" ? "ready" : p));
      warn(t("Offline. Reconnect and unmute to continue.", "Sem conexão. Reconecte e ative o microfone."));
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("offline", offline);
    window.addEventListener("pagehide", cancel);
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("offline", offline);
      window.removeEventListener("pagehide", cancel);
    };
  }, [t]);
  useEffect(() => {
    if (!compact && (lines.length || partial) && log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [lines, partial, compact]);
  useEffect(() => {
    if (!compact) panel.current?.focus();
    else if (!current.current) display("");
  }, [compact]);

  async function send(input: string, spoken = true) {
    const callId = session.active.current;
    if (!callId) return;
    const correlation = spoken ? { callId, turnId: newClientId() } : undefined;
    const question = input.trim();
    if (!question || current.current || phase !== "ready" || document.visibilityState === "hidden") return;
    const recipients = responders(question, members, fallback);
    if (!recipients.length || question.length > 4000) {
      mute(true);
      display("");
      write(question);
      warn(
        question.length > 4000
          ? t("Shorten this turn to 4,000 characters.", "Reduza a fala para 4.000 caracteres.")
          : t("Choose a speaker or address an Orbi by name.", "Escolha um Orbi ou diga o nome dele."),
      );
      return;
    }
    mic.current?.();
    mic.current = null;
    const job = new AbortController();
    current.current = job;
    const signal = job.signal;
    warn("");
    display("");
    write("");
    const next: Line[] = [...lines, { id: lines.length + 1, text: question }];
    update([...next]);
    try {
      for (const member of recipients) {
        if (signal.aborted) return;
        setPhase("thinking");
        setSpeaker(member);
        const answer = await reply(
          path,
          member,
          members,
          question,
          recent(next),
          lang,
          signal,
          (chunk) => {
            if (!signal.aborted) display((old) => (old + chunk).slice(0, 8000));
          },
          correlation,
        );
        if (signal.aborted) return;
        next.push({ id: next.length + 1, speaker: member, text: answer });
        update([...next]);
        voice.say(member.agentId, answer);
        display("");
        if (!quietRef.current) {
          setPhase("speaking");
          await new Promise<void>((resolve) => {
            const cancel = speakTurn(lang, answer, members.indexOf(member), resolve, () => {
              if (!signal.aborted) {
                warn(
                  t(
                    "Local voice unavailable. Replies are shown here.",
                    "Voz local indisponível. Leia as respostas aqui.",
                  ),
                );
                quietRef.current = true;
                silence(true);
              }
              resolve();
            });
            skip.current = () => {
              cancel();
              resolve();
            };
          });
          skip.current = null;
        }
      }
    } catch {
      if (!signal.aborted) {
        mute(true);
        warn(
          t(
            "Call interrupted. Check access and usage limits. No automatic retry.",
            "Chamada interrompida. Confira o acesso e os limites. Não houve nova tentativa automática.",
          ),
        );
      }
    } finally {
      if (current.current === job) {
        current.current = null;
        if (!signal.aborted) {
          display("");
          setSpeaker(undefined);
          setPhase("ready");
        }
      }
    }
  }
  const quietRef = useRef(false);
  const latest = useRef(send);
  useLayoutEffect(() => {
    latest.current = send;
  });
  useEffect(() => {
    if (phase !== "ready" || muted || document.visibilityState === "hidden") return;
    const cancel = listenForTurn(
      lang,
      display,
      (text) => void latest.current(text),
      () => {
        display("");
        mute(true);
        warn(
          t(
            "Local dictation unavailable. Type a turn or enable a language pack and unmute.",
            "Ditado local indisponível. Digite ou habilite o idioma e ative o microfone.",
          ),
        );
      },
    );
    mic.current = cancel;
    return () => {
      cancel();
      if (mic.current === cancel) mic.current = null;
    };
  }, [phase, muted, lang, t]);
  const micLabel = muted ? t("Unmute", "Ativar microfone") : t("Mute", "Silenciar");
  const endLabel = t("End call", "Encerrar chamada");
  const expand = t("Expand call", "Expandir chamada");
  const footer = live && (
    <>
      <button type="button" onClick={toggleMic} aria-pressed={muted}>
        {micLabel}
      </button>
      {muted && !busy && !compact && (
        <OrbiPushToTalk language={lang} display={display} send={(text) => void latest.current(text)} warn={warn} />
      )}
      {busy && (
        <button type="button" onClick={interrupt}>
          {t("Interrupt", "Interromper")}
        </button>
      )}
      <button type="button" className="oc-end" onClick={end}>
        {endLabel}
      </button>
    </>
  );
  return createPortal(
    <section
      ref={panel}
      tabIndex={-1}
      className="orbi-call"
      aria-label={t("Orbi call", "Chamada com Orbis")}
      data-compact={compact || undefined}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (!live) close();
          else minimize(!compact);
        }
      }}
    >
      {voice.guests}
      {compact && live ? (
        <div className="oc-controls">
          <button type="button" className="oc-resume" aria-label={expand} onClick={() => minimize(false)}>
            {members
              .filter((m) => !speaker || m === speaker)
              .slice(0, 3)
              .map((m) => (
                <AgentAvatar key={m.target} agentId={m.agentId} name={m.name} size="sm" running={m === speaker} />
              ))}
            <span>
              {speaker?.name ?? headline} · {status}
            </span>{" "}
            <Timer start={started} />
          </button>
          {footer}
        </div>
      ) : (
        <>
          <header>
            <span>
              {live ? (
                <>
                  <span className="oc-dot" /> <Timer start={started} /> · {status}
                </>
              ) : phase === "setup" ? (
                t("Orbi call", "Chamada com Orbis")
              ) : (
                t("Call ended", "Chamada encerrada")
              )}
            </span>
            <button
              type="button"
              aria-label={live ? t("Minimize call", "Minimizar chamada") : t("Close", "Fechar")}
              onClick={() => (live ? minimize(true) : close())}
            >
              <Icon name={live ? "chevronDown" : "close"} size={16} />
            </button>
          </header>
          {phase === "setup" ? (
            <>
              <h2>{t("Who’s joining?", "Quem vai participar?")}</h2>
              {channel && (
                <label className="ovc-share">
                  <input
                    type="checkbox"
                    disabled={session.connecting}
                    checked={shared}
                    onChange={(e) => {
                      const next = e.currentTarget.checked;
                      share(next);
                      if (next) select(members.filter((m) => ids.includes(m.agentId)));
                    }}
                  />
                  {t("Let channel members join", "Permitir que membros do canal entrem")}
                </label>
              )}
              {shared ? (
                <p>
                  {t(
                    "Channel members can see who is here and join. They hear your microphone and receive Orbi replies. Only your turns go to your selected Orbis.",
                    "Membros do canal podem ver quem está aqui e entrar. Eles ouvem seu microfone e recebem as respostas dos Orbis. Apenas suas falas vão para os Orbis selecionados.",
                  )}
                </p>
              ) : (
                <p>
                  {t(
                    "Only selected Orbis receive your words and the last three exchanges. Spoken turns are saved privately in this chat. Audio stays on this device.",
                    "Só os Orbis escolhidos recebem suas falas e as três últimas trocas. O histórico de voz fica salvo só para você nesta conversa. O áudio fica neste dispositivo.",
                  )}
                </p>
              )}
              {!options && !notice && (
                <p role="status">{t("Looking for connected Orbis…", "Buscando Orbis conectados…")}</p>
              )}
              {options?.length === 0 && (
                <p>
                  {t("Connect an AI plan to an Orbi to call it.", "Conecte um plano de IA a um Orbi para chamá-lo.")}
                </p>
              )}
              {options && (
                <div className="oc-list">
                  {options.map((m) => (
                    <label key={m.target}>
                      <AgentAvatar agentId={m.agentId} name={m.name} size="md" />
                      <span>
                        <strong>{m.name}</strong>
                        <small>
                          {m.provider} · {m.billing === "api" ? "API" : t("Plan", "Plano")} · {m.model}
                        </small>
                      </span>
                      <input
                        type="checkbox"
                        aria-label={m.name}
                        checked={members.includes(m)}
                        disabled={
                          session.connecting ||
                          (shared && !ids.includes(m.agentId)) ||
                          (!members.includes(m) && members.length >= 8)
                        }
                        onChange={(e) => {
                          const next = e.target.checked ? [...members, m] : members.filter((x) => x !== m);
                          select(next);
                          allow(false);
                          if (!next.some((n) => n.target === fallback)) choose(next[0]?.target ?? "");
                        }}
                      />
                    </label>
                  ))}
                </div>
              )}
              {api && (
                <label>
                  <input
                    type="checkbox"
                    checked={allowApi}
                    disabled={session.connecting}
                    onChange={(e) => allow(e.target.checked)}
                  />
                  {t(
                    "Allow billed API turns for the selected API Orbis",
                    "Permitir cobranças de API para os Orbis de API selecionados",
                  )}
                </label>
              )}
              {options && (
                <p>
                  {t(
                    "Unmuted speech is sent after pauses. Each reply uses your plan or the selected API. Extra usage may cost more.",
                    "Com o microfone ativo, as falas são enviadas após pausas. Cada resposta usa o plano ou a API escolhida. Uso extra pode gerar cobrança.",
                  )}
                </p>
              )}
              {!options && notice && (
                <button
                  type="button"
                  onClick={() => {
                    warn("");
                    refresh((n) => n + 1);
                  }}
                >
                  {t("Retry", "Tentar novamente")}
                </button>
              )}
            </>
          ) : (
            <>
              <div className="oc-faces" data-count={members.length}>
                {members.map((m) => (
                  <div key={m.target} data-speaking={m === speaker || undefined}>
                    <AgentAvatar agentId={m.agentId} name={m.name} size="xl" running={speaker === m} />
                    <strong>{m.name}</strong>
                  </div>
                ))}
              </div>
              {live && members.length > 1 && (
                <label className="oc-route">
                  {t("Default reply", "Resposta padrão")}
                  <select value={fallback} onChange={(e) => choose(e.target.value)}>
                    {members.map((m) => (
                      <option key={m.target} value={m.target}>
                        {m.name}
                      </option>
                    ))}
                    <option value="mentions">{t("Names only", "Só por nome")}</option>
                    <option value="everyone">{t("Everyone", "Todos")}</option>
                  </select>
                </label>
              )}
              <div className="oc-log" ref={log} role="log" aria-label={t("Transcript", "Transcrição")}>
                {!lines.length && !partial && live && (
                  <p>
                    {members.length > 1
                      ? t(
                          "Say a name or “everyone” to choose who replies.",
                          "Diga um nome ou “todos” para escolher quem responde.",
                        )
                      : t("Ask a question or type below.", "Faça uma pergunta ou digite abaixo.")}
                  </p>
                )}
                {lines.map((line) => (
                  <p key={line.id}>
                    <strong>{line.speaker?.name ?? t("You", "Você")}</strong>
                    {line.text}
                  </p>
                ))}
                {partial && (
                  <p>
                    <strong>{speaker?.name ?? t("You", "Você")}</strong>
                    {partial}
                  </p>
                )}
              </div>
              {live && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send(draft, false);
                  }}
                >
                  <input
                    aria-label={t("Your turn", "Sua fala")}
                    placeholder={t("Type a turn…", "Digite sua fala…")}
                    maxLength={4000}
                    value={draft}
                    onChange={(e) => write(e.target.value)}
                    onFocus={() => {
                      if (!muted) toggleMic();
                    }}
                  />
                  <button
                    type="submit"
                    className="oc-primary"
                    disabled={busy || !draft.trim()}
                    aria-label={t("Send", "Enviar")}
                  >
                    <Icon name="arrowUp" size={16} />
                  </button>
                </form>
              )}
            </>
          )}
          {session.failed && (
            <button type="button" onClick={session.retry}>
              {t("Retry saving call record", "Tentar salvar histórico novamente")}
            </button>
          )}
          {notice && <p role="alert">{notice}</p>}
          <div className="oc-controls">
            {phase === "setup" ? (
              <>
                <button type="button" onClick={toggleMic}>
                  {muted ? t("Start muted", "Iniciar sem microfone") : t("Mic on", "Microfone ativo")}
                </button>
                <button
                  type="button"
                  className="oc-primary"
                  disabled={session.connecting || !members.length || (api && !allowApi)}
                  onClick={() => {
                    warn("");
                    void session.connect(
                      members,
                      allowApi,
                      () => {
                        start(Date.now());
                        setPhase("ready");
                      },
                      () =>
                        warn(
                          t(
                            "Could not start the call. Check access and try again.",
                            "Não foi possível iniciar. Confira o acesso e tente de novo.",
                          ),
                        ),
                    );
                  }}
                >
                  {session.connecting ? t("Connecting…", "Conectando…") : t("Start call", "Iniciar chamada")}
                </button>
              </>
            ) : live ? (
              <>
                {footer}
                <button
                  type="button"
                  aria-pressed={quiet}
                  onClick={() => {
                    quietRef.current = !quiet;
                    silence(!quiet);
                    if (!quiet) skip.current?.();
                  }}
                >
                  {quiet ? t("Sound on", "Ativar som") : t("Sound off", "Desativar som")}
                </button>
              </>
            ) : (
              <>
                {lines.length > 0 && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(
                          lines.map((l) => (l.speaker?.name ?? t("You", "Você")) + ": " + l.text).join("\n"),
                        );
                        copy(true);
                      } catch {
                        warn(t("Copy unavailable.", "Não foi possível copiar."));
                      }
                    }}
                  >
                    {copied ? t("Copied", "Copiado") : t("Copy transcript", "Copiar transcrição")}
                  </button>
                )}
                <button type="button" className="oc-primary" onClick={close}>
                  {t("Done", "Concluir")}
                </button>
              </>
            )}
          </div>
        </>
      )}
    </section>,
    document.body,
  );
}
