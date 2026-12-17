import { newClientId } from "@cyryx-orbit/client";
import { Icon } from "@cyryx-orbit/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { callCheck } from "@/lib/call-check";
import {
  type Caller,
  type Contribution,
  callVoice,
  type Line,
  recent,
  reply,
  responders,
  roomSpeech,
} from "@/lib/orbi-call";
import { listenForTurn, speakTurn } from "@/lib/orbi-call-audio";
import { type CallAudio, playReply, recordTurn, spokenReply, unlockAudio } from "@/lib/orbi-call-media";
import { useCallSession } from "@/lib/orbi-call-records";
import { AgentAvatar, PersonAvatar } from "./AgentAvatar";
import { Handset } from "./OrbiCallHost";
import { OrbiPushToTalk } from "./OrbiPushToTalk";
import { useOrg } from "./org-context";
import "./orbi-call.css";

import { keyOf } from "./call-peer";
import { GuestListener } from "./GuestListener";
import { useSharedVoice } from "./SharedVoice";

type Props = {
  surface?: HTMLDivElement | null;
  people?: () => void;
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

// Private video never joins the audio graph, a peer connection or the call transcript.
function SelfView({ label, unavailable }: { label: string; unavailable: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let closed = false;
    let stream: MediaStream | undefined;
    const release = (media: MediaStream) => {
      for (const track of media.getTracks()) {
        track.removeEventListener("ended", unavailable);
        track.stop();
      }
    };
    const start = async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user" } });
        if (closed) return release(media);
        stream = media;
        const track = media.getVideoTracks()[0];
        if (!track || track.readyState === "ended") return unavailable();
        track.addEventListener("ended", unavailable);
        el.srcObject = media;
      } catch {
        if (!closed) unavailable();
      }
    };
    void start();
    return () => {
      closed = true;
      el.srcObject = null;
      if (stream) release(stream);
    };
  }, [unavailable]);
  return <video ref={video} className="oc-self" aria-label={label} autoPlay muted playsInline onError={unavailable} />;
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
  surface,
  people,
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
  const [support, setSupport] = useState<CallAudio>();
  const [captions, showCaptions] = useState(true);
  const [local, deviceOnly] = useState(false);
  const [duration, setDuration] = useState(0);
  const [assisted, assist] = useState(false);
  const [retryVoice, setRetryVoice] = useState<string>();
  const [holdFailed, markHold] = useState(false);
  const [micFailed, markMic] = useState(false);
  const audio = useRef<AudioContext | undefined>(undefined);
  const unlock = () => {
    audio.current = unlockAudio(audio.current);
  };
  const canSpeak = support?.speak.includes(lang);
  const canRecord =
    support?.transcribe && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
  useEffect(() => {
    const ctrl = new AbortController();
    void fetch(path + "/audio", { cache: "no-store", signal: ctrl.signal, redirect: "error" })
      .then(async (res) => {
        if (!res.ok) return;
        const caps = await res.json();
        if (!ctrl.signal.aborted && Array.isArray(caps.speak)) setSupport(caps);
      })
      .catch(() => {});
    return () => {
      ctrl.abort();
      void audio.current?.close().catch(() => {});
      audio.current = undefined;
    };
  }, [path]);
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
  const callId = session.active.current;
  const audioPath = callId ? path + "/calls/" + encodeURIComponent(callId) : "";
  const live = phase !== "setup" && phase !== "ended";
  useEffect(() => {
    if (!live || !shared) return;
    onShared?.(true);
    return () => onShared?.(false);
  }, [live, shared, onShared]);
  const [monitor, setMonitor] = useState<GainNode>();
  useEffect(() => {
    if (!live || !shared || !assisted || !audio.current?.createGain) return;
    const gain = audio.current.createGain();
    gain.connect(audio.current.destination);
    setMonitor(gain);
    return () => {
      gain.disconnect();
      setMonitor(undefined);
    };
  }, [live, shared, assisted]);
  useLayoutEffect(() => {
    if (monitor) monitor.gain.value = quiet ? 0 : 1;
  }, [quiet, monitor]);
  const voice = useSharedVoice({
    context: assisted && canSpeak ? audio.current : undefined,
    id: live && shared ? (session.active.current ?? undefined) : undefined,
    channelId,
    orgId,
    userId: me.user.id,
    muted,
    quiet,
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
          : micFailed
            ? t("Channel mic on", "Microfone do canal ativo")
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

  const [overlap] = useState(() =>
    roomSpeech(
      (parts) => {
        const last = parts.at(-1);
        if (last) void latest.current(last.text, true, last.guest, parts.length > 1 ? parts : undefined);
      },
      () =>
        warn(t("Too many overlapping voices. Please repeat briefly.", "Muitas falas simultâneas. Repita brevemente.")),
    ),
  );
  const [testing, test] = useState(false);
  const privateView = live && !shared && !compact && !testing;
  const [camera, setCamera] = useState(false);
  const [cameraError, setCameraError] = useState(false);
  const cameraUnavailable = useCallback(() => {
    setCamera(false);
    setCameraError(true);
  }, []);
  useEffect(() => {
    if (!privateView) {
      setCamera(false);
      setCameraError(false);
    }
  }, [privateView]);
  const check = useRef<ReturnType<typeof callCheck> | undefined>(undefined);
  const earlySpeech = useRef(false);
  const [verified, verify] = useState(false);
  const continuous = !!(live && assisted && canRecord && audioPath && audio.current);
  function cancelAnswer() {
    current.current?.abort();
    current.current = null;
    skip.current?.();
    skip.current = null;
    setSpeaker(undefined);
    display("");
  }
  function stop() {
    overlap.reset();
    check.current?.stop();
    check.current = undefined;
    cancelAnswer();
    mic.current?.();
    mic.current = null;
  }
  function interrupt() {
    cancelAnswer();
    setPhase("ready");
  }
  function end() {
    stop();
    setDuration(Math.floor((Date.now() - started) / 1000));
    session.finish();
    mute(true);
    warn("");
    setPhase("ended");
    minimize(false);
  }
  function toggleMic() {
    if (muted) unlock();
    markHold(false);
    markMic(false);
    mic.current?.();
    mic.current = null;
    if (!busy) display("");
    warn("");
    mute(!muted);
  }
  useLayoutEffect(() => {
    const cancel = () => {
      setCamera(false);
      overlap.reset();
      check.current?.stop();
      check.current = undefined;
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
  }, [t, overlap]);
  useEffect(() => {
    if (captions && !compact && (lines.length || partial) && log.current)
      log.current.scrollTop = log.current.scrollHeight;
  }, [lines, partial, compact, captions]);
  useEffect(() => {
    if (!compact) panel.current?.focus();
    else if (!current.current) display("");
  }, [compact]);

  async function send(input: string, spoken = true, guest?: string, parts?: Contribution[]) {
    const callId = session.active.current;
    if (!callId) return;
    if (!spoken) overlap.reset();
    const correlation = spoken ? { callId, turnId: newClientId() } : undefined;
    const utterance = input.trim();
    const label = (name: string) => name.replace(/[\r\n[\]]/g, " ").slice(0, 80);
    const question = parts
      ? parts.map((part) => "[" + (part.guest ? label(part.guest) : t("You", "Você")) + "] " + part.text).join("\n")
      : guest
        ? "[" + label(guest) + "] " + utterance
        : utterance;
    if (!question || !live || document.visibilityState === "hidden") return;
    if (current.current || skip.current) interrupt();
    const recipients = responders(utterance, members, fallback, spoken);
    if ((guest || parts) && (!recipients.length || api || question.length > 4000)) {
      warn(
        t(
          "Overlapping speech or an unclear recipient. Address one Orbi and repeat briefly.",
          "Falas simultâneas ou destinatário incerto. Diga o nome de um Orbi e repita brevemente.",
        ),
      );
      return;
    }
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
    if (!continuous) {
      mic.current?.();
      mic.current = null;
    }
    const job = new AbortController();
    current.current = job;
    const signal = job.signal;
    warn("");
    setRetryVoice(undefined);
    display("");
    write("");
    const next: Line[] = [...lines];
    for (const part of parts ?? [{ text: utterance, guest }]) {
      next.push({
        id: next.length + 1,
        text: part.guest ? "[" + label(part.guest) + "] " + part.text : part.text,
        guest: part.guest,
        combinedQuestion: parts && part === parts.at(-1) ? question : undefined,
      });
    }
    update([...next]);
    try {
      for (const member of recipients) {
        if (signal.aborted) return;
        setPhase("thinking");
        setSpeaker(member);
        let receivedFinal = false;
        const speech = spokenReply(async (text) => {
          if (signal.aborted || (quietRef.current && !voice.output)) return;
          if (testing && !receivedFinal) earlySpeech.current = true;
          setPhase("speaking");
          await new Promise<void>((resolve) => {
            const cancel = speak(text, members.indexOf(member), resolve, member.agentId);
            skip.current = () => {
              cancel();
              resolve();
            };
          });
          if (current.current === job) skip.current = null;
        });
        const answer = await reply(
          path,
          member,
          members,
          question,
          recent(next),
          lang,
          signal,
          (chunk) => {
            if (signal.aborted) return;
            display((old) => (old + chunk).slice(0, 8000));
            if (continuous && canSpeak && (!quietRef.current || voice.output)) speech.delta(chunk);
          },
          correlation,
        );
        receivedFinal = true;
        if (signal.aborted) return;
        next.push({ id: next.length + 1, speaker: member, text: answer });
        update([...next]);
        voice.say(member.agentId, answer, !!voice.output);
        display("");
        await speech.finish(answer);
        if (current.current === job && testing && check.current?.passed()) {
          verify(true);
          end();
          return;
        }
      }
    } catch {
      if (!signal.aborted) {
        skip.current?.();
        skip.current = null;
        if (testing) end();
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
  function speak(text: string, index: number, done: () => void, agentId?: string) {
    const fail = () => {
      setRetryVoice(text);
      warn(
        t(
          "Playback failed. Tap Play reply to try again.",
          "Não foi possível reproduzir. Toque em Ouvir resposta para tentar de novo.",
        ),
      );
      done();
    };
    const ctx = audio.current;
    const local = () => speakTurn(lang, text, index, done, fail);
    if (!assisted || !canSpeak || !ctx || !audioPath) return local();
    let fallback: (() => void) | undefined;
    const stopVoice = playReply(
      { context: ctx, url: audioPath, language: lang, voiceSlot: callVoice(members, index) },
      text,
      done,
      (played) => {
        if (played) return fail();
        if (agentId && voice.output) voice.say(agentId, text, false);
        if (quietRef.current) done();
        else fallback = local();
      },
      agentId ? voice.output : undefined,
      agentId ? monitor : undefined,
      () => check.current?.playback(),
    );
    return () => {
      stopVoice();
      fallback?.();
    };
  }
  const quietRef = useRef(false);
  const barge = useRef(() => {});
  const stopTest = useRef(end);
  const latest = useRef(send);
  useLayoutEffect(() => {
    latest.current = send;
    stopTest.current = end;
    barge.current = () => {
      if (skip.current) check.current?.pause();
      if (current.current || skip.current) interrupt();
    };
  });
  const listening = continuous || phase === "ready";
  useEffect(() => {
    if (!listening || muted || document.visibilityState === "hidden") return;
    if (shared && assisted && canRecord && !voice.room) return;
    const complete = (text: string) => {
      if (testing && !check.current?.accept()) return;
      void latest.current(text);
    };
    const failed = (reason?: string) => {
      display("");
      if (testing) stopTest.current();
      if (!shared) mute(true);
      markMic(true);
      warn(
        reason === "permission"
          ? t(
              "Allow microphone access in your browser, then unmute.",
              "Permita o microfone no navegador e ative-o novamente.",
            )
          : assisted && canRecord
            ? t(
                "Could not transcribe. Check the microphone and retry.",
                "Não foi possível transcrever. Confira o microfone e tente novamente.",
              )
            : t("On-device dictation is unavailable.", "Ditado local indisponível."),
      );
    };
    if (testing) {
      if (!audio.current || !canRecord || !assisted || !audioPath || shared) return;
      check.current = callCheck({ context: audio.current, url: audioPath, language: lang }, failed);
    }
    const cancel =
      assisted && canRecord && audio.current && audioPath
        ? recordTurn(
            { context: audio.current, url: audioPath, language: lang },
            display,
            complete,
            failed,
            false,
            check.current?.stream ?? voice.room?.local,
            {
              syntheticPlaying: testing ? () => check.current?.playing() ?? false : undefined,
              onSpeech: (signal) => {
                if (testing && !check.current?.expectingInput()) return;
                barge.current();
                if (shared && !api) return overlap.start(signal);
              },
            },
          )
        : listenForTurn(lang, display, complete, failed);
    mic.current = cancel;
    return () => {
      cancel();
      check.current?.stop();
      check.current = undefined;
      if (mic.current === cancel) mic.current = null;
    };
  }, [testing, listening, muted, lang, t, assisted, canRecord, audioPath, shared, voice.room, api, overlap]);
  useEffect(() => {
    if (!testing || !live) return;
    if (muted || document.visibilityState === "hidden") {
      stopTest.current();
      warn(
        t(
          "Voice test stopped. Keep this tab visible and connected during the test.",
          "Teste de voz interrompido. Mantenha a aba visível e conectada durante o teste.",
        ),
      );
      return;
    }
    const timeout = window.setTimeout(() => {
      stopTest.current();
      warn(
        t(
          "Voice test timed out. Check the plan and audio connection.",
          "O teste expirou. Verifique o plano e o áudio.",
        ),
      );
    }, 150000);
    return () => window.clearTimeout(timeout);
  }, [testing, live, muted, t]);
  const eligible = shared && live && assisted && canRecord && !api;
  const offerMic = !shared && micFailed && !assisted && canRecord;
  const micLabel = muted ? t("Unmute", "Ativar microfone") : t("Mute", "Silenciar");
  const serverAudio = !!(canRecord || canSpeak) && !local;
  function connect(probe = false) {
    test(probe);
    earlySpeech.current = false;
    verify(false);
    warn("");
    unlock();
    if (probe && !audio.current) {
      warn(t("Audio unavailable.", "Áudio indisponível."));
      return;
    }
    assist(serverAudio);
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
  }
  const endLabel = t("End call", "Encerrar chamada");
  const expand = t("Expand call", "Expandir chamada");
  const footer = live && (
    <>
      {!testing && !offerMic && (
        <button type="button" onClick={toggleMic} aria-pressed={muted}>
          {privateView && (
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <rect x="9" y="2" width="6" height="13" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v4m-3 0h6" />
            </svg>
          )}
          {micLabel}
        </button>
      )}
      {!testing && !offerMic && muted && !busy && !compact && (
        <OrbiPushToTalk
          orbit={
            assisted && canRecord && audio.current && audioPath
              ? { context: audio.current, url: audioPath, language: lang }
              : undefined
          }
          language={lang}
          display={display}
          send={(text) => void latest.current(text)}
          warn={(message) => {
            warn(message);
            markHold(!!message);
          }}
        />
      )}
      {busy && !testing && (
        <button type="button" onClick={interrupt}>
          {t("Interrupt", "Interromper")}
        </button>
      )}
      <button type="button" className="oc-end" aria-label={endLabel} title={endLabel} onClick={end}>
        <Handset />
      </button>
    </>
  );
  return createPortal(
    <section
      ref={panel}
      tabIndex={-1}
      className="orbi-call"
      data-live={live || undefined}
      data-preview={privateView || undefined}
      data-setup={phase === "setup" || undefined}
      data-inline={(!!surface && phase !== "setup") || undefined}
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
      {eligible &&
        audio.current &&
        voice.people.map((p) => {
          const track = p.stream.getAudioTracks()[0];
          if (
            !p.listening ||
            p.state !== "connected" ||
            !p.presence.mic ||
            !track ||
            !audio.current ||
            p.presence.orbis?.length
          )
            return null;
          const key = keyOf(p.presence);
          return (
            <GuestListener
              key={key}
              track={track}
              context={audio.current}
              url={audioPath}
              language={lang}
              onSpeech={(signal) => {
                barge.current();
                return overlap.start(signal, p.presence.name);
              }}
              onTurn={(text) => void latest.current(text, true, p.presence.name)}
              onError={() => warn(t("Could not transcribe ", "Não foi possível transcrever ") + p.presence.name)}
            />
          );
        })}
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
                  {continuous && !muted && busy && <span className="oc-live-mic"> · {t("Listening", "Ouvindo")}</span>}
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
              <div className="oc-intro">
                <Handset />
                <h2>{name}</h2>
              </div>
              {people && surface && (
                <button
                  type="button"
                  disabled={session.connecting}
                  onClick={() => {
                    close();
                    people();
                  }}
                >
                  {t("Call people only", "Ligar apenas para pessoas")}
                </button>
              )}
              {channel && (
                <label className="ovc-share">
                  <input
                    type="checkbox"
                    disabled={session.connecting}
                    checked={shared}
                    onChange={(e) => {
                      const next = e.currentTarget.checked;
                      share(next);
                      if (next) {
                        const kept = members.filter((m) => ids.includes(m.agentId));
                        select(kept);
                        allow(false);
                        if (!kept.some((m) => m.target === fallback)) choose(kept[0]?.target ?? "");
                      }
                    }}
                  />
                  {t("Let channel members join", "Permitir que membros do canal entrem")}
                </label>
              )}
              {channel && (
                <p>
                  {t(
                    "Camera and screen sharing are available to people in expanded, shared calls. Orbis only receive audio.",
                    "A câmera e a tela ficam disponíveis para as pessoas na chamada compartilhada e expandida. Os Orbis só recebem áudio.",
                  )}
                </p>
              )}
              {shared ? (
                <p>
                  {t(
                    "Channel members can see who is here and join. They hear your microphone and receive Orbi replies. With Orbit audio, consenting participants can speak to Orbis on your plan. You keep the transcript.",
                    "Membros do canal podem ver quem está aqui e entrar. Eles ouvem seu microfone e recebem as respostas dos Orbis. Com áudio do Orbit, quem aceitar a transcrição pode falar com os Orbis pelo seu plano. A transcrição fica com você.",
                  )}
                </p>
              ) : (
                <p>
                  {t(
                    "Selected Orbis hear you and get the last three exchanges. Your transcript is private. Camera video stays on this device.",
                    "Os Orbis escolhidos recebem sua fala e as três últimas trocas. A transcrição é privada. O vídeo da câmera fica neste dispositivo.",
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
                    <label key={m.target} className="ac-faceline">
                      <AgentAvatar agentId={m.agentId} name={m.name} size="md" />
                      <span className="ac-captop">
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
              {shared && (api || !canRecord || local) && (
                <p role="status">
                  {t(
                    "Only your turns reach Orbis. For group voice, choose plan Orbis and Orbit transcription.",
                    "Só suas falas chegam aos Orbis. Para voz em grupo, use Orbis do plano e transcrição do Orbit.",
                  )}
                </p>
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
              {live && (
                <div className="oc-faces" data-count={members.length + 1}>
                  <div>
                    {privateView && camera ? (
                      <SelfView label={t("Your local video", "Seu vídeo local")} unavailable={cameraUnavailable} />
                    ) : (
                      <PersonAvatar id={me.user.id} name={me.user.name} size="xl" />
                    )}
                    <strong>{t("You", "Você")}</strong>
                  </div>
                  {members.map((m) => (
                    <div key={m.target} data-speaking={m === speaker || undefined}>
                      <AgentAvatar agentId={m.agentId} name={m.name} size="xl" running={speaker === m} />
                      <strong>{m.name}</strong>
                    </div>
                  ))}
                </div>
              )}
              {live && (
                <div className="oc-tools">
                  {privateView && (
                    <button
                      type="button"
                      aria-pressed={camera}
                      onClick={() => {
                        setCameraError(false);
                        setCamera(!camera);
                      }}
                    >
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinejoin="round"
                        aria-hidden="true"
                      >
                        <rect x="2" y="6" width="14" height="12" rx="3" />
                        <path d="M16 10l6-3v10l-6-3" />
                      </svg>
                      {camera ? t("Stop video", "Desligar câmera") : t("Start video", "Ligar câmera")}
                    </button>
                  )}
                  <button type="button" aria-pressed={captions} onClick={() => showCaptions(!captions)}>
                    {privateView && (
                      <svg
                        width="18"
                        height="18"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <rect x="2" y="4" width="20" height="16" rx="4" />
                        <path d="M6 11h4m4 0h4M6 15h12" />
                      </svg>
                    )}
                    {t("Captions", "Legendas")}
                  </button>
                  {members.length > 1 && (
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
                </div>
              )}
              {privateView && cameraError && (
                <p role="status">
                  {t(
                    "Camera unavailable. Check camera permissions and try again.",
                    "Câmera indisponível. Verifique a permissão e tente novamente.",
                  )}
                </p>
              )}
              {!live && (
                <strong>
                  {Math.floor(duration / 60)}:{String(duration % 60).padStart(2, "0")} · {headline}
                </strong>
              )}
              <div
                hidden={live && !captions}
                className="oc-log"
                ref={log}
                role="log"
                aria-label={t("Transcript", "Transcrição")}
              >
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
                    <strong>{line.speaker?.name ?? line.guest ?? t("You", "Você")}</strong>
                    {line.guest ? line.text.slice(line.text.indexOf("] ") + 2) : line.text}
                  </p>
                ))}
                {partial && (
                  <p>
                    <strong>{speaker?.name ?? t("You", "Você")}</strong>
                    {partial}
                  </p>
                )}
              </div>
              {live && !testing && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    unlock();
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
                    disabled={!draft.trim()}
                    aria-label={t("Send", "Enviar")}
                  >
                    <Icon name="arrowUp" size={16} />
                  </button>
                </form>
              )}
            </>
          )}
          {phase === "setup" && (canRecord || canSpeak) && (
            <div className="oc-audio">
              <p>
                {local
                  ? t(
                      "Voice processing stays on this device. A language pack may be required.",
                      "Processamento de voz neste dispositivo. Pode exigir pacote de idioma.",
                    )
                  : t(
                      "Orbit will process speech and replies on this server.",
                      "O Orbit processará falas e respostas neste servidor.",
                    )}
              </p>
              <button type="button" disabled={session.connecting} onClick={() => deviceOnly(!local)}>
                {local
                  ? t("Use Orbit audio", "Usar áudio do Orbit")
                  : t("Use device audio only", "Usar somente áudio local")}
              </button>
            </div>
          )}
          {phase === "setup" &&
            !shared &&
            !api &&
            members.length === 1 &&
            canRecord &&
            canSpeak &&
            serverAudio &&
            !muted && (
              <details>
                <summary>{t("Test hands-free calling", "Testar conversa por voz")}</summary>
                <p>
                  {t(
                    "Two synthetic questions interrupt a spoken answer. Uses up to two plan replies and saves a private call. Your microphone stays off. Keep this tab visible.",
                    "Duas perguntas sintéticas testam a interrupção de uma resposta falada. Usa até duas respostas do plano e salva uma chamada privada. Seu microfone fica desligado. Mantenha a aba visível.",
                  )}
                </p>
                <button type="button" disabled={session.connecting} onClick={() => connect(true)}>
                  {t("Run voice test", "Iniciar teste de voz")}
                </button>
              </details>
            )}
          {testing && live && !muted && (
            <p role="status">
              {t("Testing with synthetic voice · Microphone off", "Teste com voz sintética · Microfone desligado")}
            </p>
          )}
          {verified && phase === "ended" && (
            <p role="status">
              {t(
                "Voice test passed · Interruption detected and second reply played",
                "Teste concluído · Interrupção detectada e segunda resposta reproduzida",
              )}
              {earlySpeech.current &&
                t(" · Speech synthesis started before completion", " · Síntese iniciada antes do fim da resposta")}
            </p>
          )}
          {session.failed && (
            <button type="button" onClick={session.retry}>
              {t("Retry saving call record", "Tentar salvar histórico novamente")}
            </button>
          )}
          {notice && <p role="alert">{notice}</p>}
          {live && !assisted && (((micFailed || holdFailed) && canRecord) || (retryVoice && canSpeak)) && (
            <div className="oc-recover">
              <p>
                {t(
                  "Orbit can process speech and replies on this server.",
                  "O Orbit pode processar falas e respostas neste servidor.",
                )}
              </p>
              <button
                type="button"
                className="oc-primary"
                onClick={() => {
                  unlock();
                  assist(true);
                  if (shared) markMic(false);
                  warn("");
                  if (micFailed && !holdFailed && canRecord && !shared) {
                    markMic(false);
                    mute(false);
                  }
                }}
              >
                {t("Use Orbit audio", "Usar áudio do Orbit")}
              </button>
            </div>
          )}
          {live && retryVoice && !busy && (
            <button
              type="button"
              onClick={() => {
                unlock();
                if (!continuous) mic.current?.();
                warn("");
                quietRef.current = false;
                silence(false);
                setPhase("speaking");
                setRetryVoice(undefined);
                skip.current = speak(retryVoice, 0, () => {
                  skip.current = null;
                  setPhase("ready");
                });
              }}
            >
              {t("Play reply", "Ouvir resposta")}
            </button>
          )}
          <div className="oc-controls">
            {phase === "setup" ? (
              <>
                <button type="button" onClick={toggleMic}>
                  {muted ? t("Unmute", "Ativar microfone") : t("Start muted", "Iniciar sem microfone")}
                </button>
                <button
                  type="button"
                  className="oc-primary"
                  disabled={session.connecting || !members.length || (api && !allowApi)}
                  onClick={() => connect()}
                >
                  {session.connecting
                    ? t("Connecting…", "Conectando…")
                    : serverAudio
                      ? t("Start with Orbit audio", "Iniciar com áudio do Orbit")
                      : t("Start call", "Iniciar chamada")}
                </button>
              </>
            ) : live ? (
              <>
                {footer}
                <button
                  type="button"
                  disabled={testing}
                  aria-pressed={quiet}
                  onClick={() => {
                    if (quiet) unlock();
                    quietRef.current = !quiet;
                    silence(!quiet);
                    if (!quiet && !voice.output) skip.current?.();
                  }}
                >
                  {privateView && <Icon name="volume" size={18} />}
                  {quiet ? t("Enable sound", "Ativar som") : t("Mute sound", "Silenciar som")}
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
                          lines
                            .map(
                              (l) =>
                                (l.speaker?.name ?? l.guest ?? t("You", "Você")) +
                                ": " +
                                (l.guest ? l.text.slice(l.text.indexOf("] ") + 2) : l.text),
                            )
                            .join("\n"),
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
                <button
                  type="button"
                  className="oc-primary"
                  disabled={session.failed}
                  onClick={() => {
                    update([]);
                    write("");
                    warn("");
                    copy(false);
                    allow(false);
                    share(false);
                    mute(false);
                    silence(false);
                    quietRef.current = false;
                    markMic(false);
                    markHold(false);
                    setRetryVoice(undefined);
                    setPhase("setup");
                    test(false);
                    verify(false);
                    if (!testing && !api && !shared && assisted === serverAudio) connect();
                  }}
                >
                  {t("Call again", "Ligar novamente")}
                </button>
                <button type="button" onClick={close}>
                  {t("Done", "Concluir")}
                </button>
              </>
            )}
          </div>
        </>
      )}
    </section>,
    phase === "setup" ? document.body : (surface ?? document.body),
  );
}
