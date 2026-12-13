import { type Message, newClientId, useAuthConfig } from "@cyryx-orbit/client";
import { listenable, readAloudLanguage, readAloudUrl } from "@cyryx-orbit/client/lib/read-aloud";
import { voiceOf, voiceParts } from "@cyryx-orbit/client/lib/voice";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { listen, stopListening } from "@/lib/read-aloud";
import { useConnectionStatus, useLive } from "@/realtime/context";
import { useDictation, useSpokenInput } from "./spoken-input";

const labels = {
  pt: {
    start: "Ouvir em voz alta as respostas aos meus áudios",
    ready: "Grave pelo microfone. O áudio fica na conversa e a resposta toca em voz alta.",
    waiting: "Aguardando a resposta por voz…",
    playing: "Lendo a resposta em voz alta…",
    failed: "Não foi possível tocar a resposta. Leia a mensagem na conversa.",
    expired: "A espera terminou. A resposta ficará na conversa.",
    end: "Encerrar voz",
    stop: "Parar leitura",
    retry: "Ouvir resposta",
    offline: "Reconectando. O áudio não será repetido automaticamente.",
    resumed: "Conexão recuperada. Toque para ouvir a resposta.",
    review: "Confira a ação, os arquivos e os destinatários na conversa.",
    show: "Ver pedido de aprovação",
    dictate: "Ditar neste dispositivo",
    listening: "Ditado local em andamento. Esc para descartar.",
    finish: "Parar ditado",
    check: "Confira o texto antes de enviar. O áudio não será anexado.",
    draft: "Usar no rascunho",
    discard: "Descartar",
    unheard: "Não foi possível transcrever neste dispositivo.",
  },
  en: {
    start: "Read replies to my voice messages aloud",
    ready: "Use the mic to record. Your audio stays in the chat and the reply plays aloud.",
    waiting: "Waiting for a spoken reply…",
    playing: "Reading the reply aloud…",
    failed: "Couldn’t play the reply. You can read it in the chat.",
    expired: "The wait has ended. You can read the reply in the chat.",
    end: "End voice mode",
    stop: "Stop reading",
    retry: "Play reply",
    offline: "Reconnecting. Audio will not replay automatically.",
    resumed: "Reconnected. Press play to hear the reply.",
    review: "Check the action, files and recipients in the chat.",
    show: "View approval request",
    dictate: "Dictate on this device",
    listening: "Listening on this device. Press Esc to discard.",
    finish: "Stop dictation",
    check: "Review the text before sending. Audio stays on this device.",
    draft: "Use in draft",
    discard: "Discard",
    unheard: "Couldn't transcribe on this device.",
  },
};

// Only use installed voices. Never fall back to the browser's default (possibly remote) service.
function useDeviceVoice(language: string | null) {
  const [voice, setVoice] = useState<SpeechSynthesisVoice>();
  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!language || !synth || !window.SpeechSynthesisUtterance) {
      setVoice(undefined);
      return;
    }
    const update = () => {
      const local = synth.getVoices().filter((v) => v.localService);
      const match = readAloudLanguage(
        language,
        local.map((v) => v.lang),
      );
      setVoice(local.find((v) => v.lang === match));
    };
    update();
    synth.addEventListener("voiceschanged", update);
    return () => synth.removeEventListener("voiceschanged", update);
  }, [language]);
  return voice;
}

interface Conversation {
  orgId: string;
  channelId: string;
  personId: string;
  agentId?: string;
  language: string;
  messages?: Message[];
  onReview: (messageId: string) => void;
  onDraft: (text: string) => string;
}

interface Session {
  scope: string;
  phase: "ready" | "waiting" | "playing" | "failed" | "expired" | "review" | "resumed";
  clientId?: string;
  retryId?: string;
  interrupted?: boolean;
  approvalMessage?: string;
  draft?: string;
  textOnly?: boolean;
}

/** Follow only an explicit voice note or its reviewed local dictation, never chat history or unsolicited replies. */
export function useSpokenTurns({
  orgId,
  channelId,
  personId,
  agentId,
  language,
  messages,
  onReview,
  onDraft,
}: Conversation) {
  const words = language.startsWith("pt") ? labels.pt : labels.en;
  const server = readAloudLanguage(language, useAuthConfig().data?.readAloud);
  const device = useDeviceVoice(agentId && !server ? language : null);
  const scope = agentId && (server || device) ? `${orgId}:${channelId}:${personId}:${agentId}:${language}` : null;
  const [session, setSession] = useState<Session | null>(null);
  const active = session?.scope === scope;
  const { input, caption, onCapture } = useSpokenInput(active ? scope : null, language);
  const dictation = useDictation(active ? scope : null, language, input?.chosen);
  const connection = useConnectionStatus();
  const disconnected = connection === "closed" || connection === "reconnecting";
  const stale = session !== null && !active;
  const pending = active && session?.phase === "waiting" ? session.clientId : undefined;
  const playback = useRef<(() => void) | null>(null);
  const silence = useCallback(() => {
    playback.current?.();
    playback.current = null;
  }, []);
  const end = useCallback(() => {
    silence();
    setSession(null);
  }, [silence]);

  // Leave transport retries to the existing idempotent outbox. A newly connected speaker
  // may be in a different room. Resuming playback is always a fresh human gesture.
  useLayoutEffect(() => {
    if (!active || !disconnected) return;
    if (session?.phase === "playing") {
      silence();
      setSession({ ...session, phase: "resumed" });
    } else if (session?.phase === "waiting" && !session.interrupted) {
      setSession({ ...session, interrupted: true });
    }
  }, [active, disconnected, session, silence]);

  useLayoutEffect(() => {
    if (!active) {
      if (stale) end();
      return;
    }
    const hide = () => {
      if (document.visibilityState === "hidden") end();
    };
    window.addEventListener("pagehide", end);
    document.addEventListener("visibilitychange", hide);
    return () => {
      silence();
      window.removeEventListener("pagehide", end);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [active, end, silence, stale]);

  // A delayed reconnect or a long-running job must not speak unexpectedly minutes later.
  useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => {
      setSession((s) => (s?.clientId === pending && s.phase === "waiting" ? { scope: s.scope, phase: "expired" } : s));
    }, 90_000);
    return () => window.clearTimeout(timer);
  }, [pending]);

  const play = useCallback(
    (reply: Message, clientId: string) => {
      if (!scope || playback.current || document.visibilityState === "hidden") return;
      const finish = (failed = false) => {
        playback.current = null;
        setSession((s) => {
          if (s?.clientId !== clientId) return s;
          return failed ? { scope, phase: "failed", clientId, retryId: reply.id } : { scope, phase: "ready" };
        });
      };
      setSession({ scope, phase: "playing", clientId, retryId: reply.id });
      try {
        if (server) {
          playback.current = listen(
            reply.id,
            readAloudUrl(orgId, reply.id, server),
            () => finish(true),
            () => finish(),
          );
        } else if (device) {
          stopListening();
          const synth = window.speechSynthesis;
          const utterance = new window.SpeechSynthesisUtterance(reply.body);
          utterance.voice = device;
          utterance.lang = device.lang;
          utterance.onend = () => finish();
          utterance.onerror = () => finish(true);
          playback.current = () => {
            utterance.onend = null;
            utterance.onerror = null;
            synth.cancel();
          };
          synth.speak(utterance);
        }
      } catch {
        finish(true);
      }
    },
    [scope, server, orgId, device],
  );

  const source = pending
    ? messages?.find(
        (m) =>
          m.clientId === pending &&
          !m.local &&
          !m.threadId &&
          m.channelId === channelId &&
          m.author.type === "person" &&
          m.author.id === personId &&
          (session?.textOnly || voiceOf(m.meta)),
      )
    : undefined;
  const receipt = useLive((s) => (source ? s.receipts[source.id] : undefined));
  useEffect(() => {
    if (!source || !agentId || !scope || !pending) return;
    const phase = receipt?.agents.find(([id]) => id === agentId)?.[1];
    const saved = source.receipts?.handled.find((h) => h.agentId === agentId);
    const runId = receipt?.runOf?.[agentId] ?? saved?.runId;
    const approval =
      runId &&
      messages?.findLast(
        (m) =>
          m.channelId === channelId &&
          !m.threadId &&
          !m.local &&
          m.agentRunId === runId &&
          m.author.type === "agent" &&
          m.author.id === agentId &&
          typeof m.meta?.approvalId === "string",
      );
    if (approval) {
      setSession({ scope, phase: "review", approvalMessage: approval.id });
      return;
    }
    if (
      (phase && ["failed", "passed", "canceled", "no_ai", "asking"].includes(phase)) ||
      (!phase && (saved?.passed || saved?.status === "failed" || saved?.status === "canceled"))
    ) {
      setSession({ scope, phase: "ready" });
      return;
    }
    if (!runId || (phase ? phase !== "handled" : saved?.status !== "done")) return;
    const reply = messages?.findLast(
      (m) =>
        m.channelId === channelId &&
        !m.threadId &&
        m.author.id === agentId &&
        m.agentRunId === runId &&
        m.createdAt >= source.createdAt &&
        listenable(m) &&
        !m.meta?.approvalId &&
        !m.meta?.sayNow &&
        !m.meta?.usageWait &&
        !m.meta?.brainUnavailable,
    );
    if (!reply || disconnected) return;
    if (session?.interrupted) setSession({ scope, phase: "resumed", clientId: pending, retryId: reply.id });
    else play(reply, pending);
  }, [agentId, channelId, messages, pending, play, receipt, scope, source, disconnected, session?.interrupted]);

  const reset = () => {
    silence();
    dictation.clear();
    if (active) stopListening();
    if (active && scope) setSession({ scope, phase: "ready" });
  };
  // Autoplay may need a user gesture. A retry re-reads the same message without re-sending the recording.
  const retry =
    active && session?.retryId
      ? messages?.find(
          (m) =>
            m.id === session.retryId &&
            m.channelId === channelId &&
            !m.threadId &&
            m.author.id === agentId &&
            !m.meta?.approvalId &&
            listenable(m),
        )
      : undefined;
  const retryClient = session?.clientId;
  const reviewId = active ? session?.approvalMessage : undefined;
  const transcript = source ? voiceParts(source).words : undefined;
  const listening = dictation.status === "listening";
  const reviewing = dictation.status === "review";
  const dictationAction = () => {
    if (listening) dictation.finish();
    else if (reviewing && scope) {
      const draft = onDraft(dictation.text);
      dictation.clear();
      setSession({ scope, phase: "ready", draft });
    } else {
      reset();
      void dictation.start();
    }
  };
  const status = listening
    ? words.listening
    : reviewing
      ? words.check
      : dictation.status === "failed"
        ? words.unheard
        : disconnected
          ? words.offline
          : words[session?.phase ?? "ready"];
  return {
    controls: scope
      ? {
          active,
          start: words.start,
          status,
          dictate: dictation.available
            ? {
                label: listening ? words.finish : reviewing ? words.draft : words.dictate,
                run: dictationAction,
                discard: listening || reviewing ? { label: words.discard, run: dictation.clear } : undefined,
              }
            : undefined,
          input,
          caption: active ? dictation.text || caption || transcript || retry?.body || undefined : undefined,
          onCapture,
          onInterrupt: reset,
          end: words.end,
          action:
            session?.phase === "playing"
              ? { label: words.stop, run: reset }
              : reviewId
                ? { label: words.show, run: () => onReview(reviewId) }
                : !disconnected && retry && retryClient
                  ? { label: words.retry, run: () => play(retry, retryClient) }
                  : undefined,
          toggle: () => {
            if (!active) setSession({ scope, phase: "ready" });
            else end();
          },
        }
      : undefined,
    reset,
    beginDraft: (text: string) => {
      if (
        !active ||
        !scope ||
        !session?.draft ||
        session.draft !== text.trim() ||
        document.visibilityState === "hidden"
      )
        return;
      const clientId = newClientId();
      setSession({ scope, phase: "waiting", clientId, interrupted: disconnected, textOnly: true });
      return clientId;
    },
    begin: () => {
      if (!active || !scope || document.visibilityState === "hidden") return;
      const clientId = newClientId();
      setSession({ scope, phase: "waiting", clientId, interrupted: disconnected });
      return clientId;
    },
    refused: (id: string) => setSession((s) => (s?.clientId === id ? { scope: s.scope, phase: "ready" } : s)),
  };
}
