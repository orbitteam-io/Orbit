import { type Message, newClientId, useAuthConfig } from "@cyryx-orbit/client";
import { listenable, readAloudLanguage, readAloudUrl } from "@cyryx-orbit/client/lib/read-aloud";
import { voiceOf } from "@cyryx-orbit/client/lib/voice";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { listen, stopListening } from "@/lib/read-aloud";
import { useLive } from "@/realtime/context";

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
}

interface Session {
  scope: string;
  phase: "ready" | "waiting" | "playing" | "failed" | "expired";
  clientId?: string;
  retryId?: string;
}

/** One deliberate recording per turn. Never read history, a typed exchange or an unsolicited DM aloud. */
export function useSpokenTurns({ orgId, channelId, personId, agentId, language, messages }: Conversation) {
  const words = language.startsWith("pt") ? labels.pt : labels.en;
  const server = readAloudLanguage(language, useAuthConfig().data?.readAloud);
  const device = useDeviceVoice(agentId && !server ? language : null);
  const scope = agentId && (server || device) ? `${orgId}:${channelId}:${personId}:${agentId}:${language}` : null;
  const [session, setSession] = useState<Session | null>(null);
  const active = session?.scope === scope;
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
      setSession({ scope, phase: "playing", clientId });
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
          voiceOf(m.meta),
      )
    : undefined;
  const receipt = useLive((s) => (source ? s.receipts[source.id] : undefined));
  useEffect(() => {
    if (!source || !agentId || !scope || !pending) return;
    const phase = receipt?.agents.find(([id]) => id === agentId)?.[1];
    const saved = source.receipts?.handled.find((h) => h.agentId === agentId);
    if (
      (phase && ["failed", "passed", "canceled", "no_ai", "waiting", "asking"].includes(phase)) ||
      (!phase && (saved?.passed || saved?.status === "failed" || saved?.status === "canceled"))
    ) {
      setSession({ scope, phase: "ready" });
      return;
    }
    const runId = receipt?.runOf?.[agentId] ?? saved?.runId;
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
    if (reply) play(reply, pending);
  }, [agentId, channelId, messages, pending, play, receipt, scope, source]);

  const reset = () => {
    silence();
    if (active && scope) setSession({ scope, phase: "ready" });
  };
  // Autoplay may need a user gesture. A retry re-reads the same message without re-sending the recording.
  const retry = session?.retryId ? messages?.find((m) => m.id === session.retryId && listenable(m)) : undefined;
  const retryClient = session?.clientId;
  return {
    controls: scope
      ? {
          active,
          start: words.start,
          status: words[session?.phase ?? "ready"],
          end: words.end,
          action:
            session?.phase === "playing"
              ? { label: words.stop, run: reset }
              : retry && retryClient
                ? { label: words.retry, run: () => play(retry, retryClient) }
                : undefined,
          toggle: () => {
            if (!active) setSession({ scope, phase: "ready" });
            else end();
          },
        }
      : undefined,
    reset,
    begin: () => {
      if (!active || !scope || document.visibilityState === "hidden") return;
      const clientId = newClientId();
      setSession({ scope, phase: "waiting", clientId });
      return clientId;
    },
    refused: (id: string) => setSession((s) => (s?.clientId === id ? { scope: s.scope, phase: "ready" } : s)),
  };
}
