import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { createRoomMix } from "@/lib/room-mix";
import { useRealtimeConnection } from "@/realtime/context";
import { PersonAvatar } from "./AgentAvatar";
import { keyOf, type Participant, type Signal } from "./call-peer";
import { CallSession } from "./call-session";

import "./shared-voice.css";

function Preview({ stream, name }: { stream: MediaStream; name: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    video.srcObject = stream;
    return () => {
      video.srcObject = null;
    };
  }, [stream]);
  return (
    <video ref={ref} aria-label={name} autoPlay muted playsInline>
      <track kind="captions" />
    </video>
  );
}

function Guest({ peer, quiet }: { peer: Participant; quiet: boolean }) {
  const { i18n } = useTranslation();
  const audio = useRef<HTMLAudioElement>(null);
  const [blocked, set] = useState(false);
  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    el.srcObject = peer.stream;
    void el.play().catch(() => set(true));
    return () => {
      el.srcObject = null;
    };
  }, [peer.stream]);
  return (
    <span className="ovc-guest">
      {peer.presence.camera ? (
        <Preview stream={peer.stream} name={peer.presence.name} />
      ) : (
        <PersonAvatar id={peer.presence.userId} name={peer.presence.name} size="sm" />
      )}
      {peer.presence.name}
      <audio ref={audio} muted={quiet} autoPlay>
        <track kind="captions" />
      </audio>
      {blocked && (
        <button
          type="button"
          aria-label={`${i18n.language.startsWith("pt") ? "Ouvir" : "Play audio for"} ${peer.presence.name}`}
          onClick={() =>
            void audio.current
              ?.play()
              .then(() => set(false))
              .catch(() => set(true))
          }
        >
          ▶
        </button>
      )}
    </span>
  );
}

export function useSharedVoice({
  id,
  channelId,
  orgId,
  userId,
  muted,
  quiet,
  speakerId,
  context,
  onError,
}: {
  id?: string;
  channelId: string;
  orgId: string;
  userId: string;
  muted: boolean;
  quiet: boolean;
  speakerId?: string;
  context?: AudioContext;
  onError: () => void;
}) {
  const { i18n } = useTranslation();
  const t = (en: string, pt: string) => (i18n.language.startsWith("pt") ? pt : en);
  const otherDevice = t("You · other device", "Você · outro dispositivo");
  const [room, setRoom] = useState<CallSession | null>(null);
  const [output, setOutput] = useState<MediaStreamAudioDestinationNode>();
  const [camera, setCamera] = useState(false);
  const [screen, setScreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const connection = useRealtimeConnection();
  const [people, list] = useState<Participant[]>([]);
  const [notes, write] = useState<string[]>([]);
  const session = useRef<CallSession | null>(null);
  const fail = useRef(onError);
  fail.current = onError;
  const silent = useRef(muted);
  silent.current = muted;
  useEffect(() => {
    if (!id) return;
    if (connection?.status !== "open") {
      fail.current();
      return;
    }
    let closed = false;
    const cleanups: (() => void)[] = [];
    const stop = () => {
      if (closed) return;
      closed = true;
      for (const off of cleanups) off();
      session.current?.stop();
      session.current = null;
      setRoom(null);
      setOutput(undefined);
      setCamera(false);
      setScreen(false);
      setBusy(false);
      setError("");
      list([]);
      write([]);
    };
    const lost = () => {
      if (!closed) {
        stop();
        fail.current();
      }
    };
    cleanups.push(
      connection.onStatus((status) => {
        if (status !== "open") lost();
      }),
    );
    window.addEventListener("pagehide", lost);
    cleanups.push(() => window.removeEventListener("pagehide", lost));
    void (async () => {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      if (closed) {
        for (const t of stream.getTracks()) t.stop();
        return;
      }
      for (const track of stream.getAudioTracks()) track.enabled = !silent.current;
      const room = new CallSession(
        `/api/app/organizations/${orgId}/channels/${channelId}/call`,
        stream,
        list,
        (kind) => {
          if (kind === "left") lost();
          if (!closed && kind === "screen") setScreen(false);
        },
        (text) => write((entries) => [...entries.slice(-4), text]),
        id,
      );
      session.current = room;
      const mix = context && createRoomMix(context, stream);
      if (mix) {
        room.outgoing = mix.output.stream;
        cleanups.push(mix.stop);
        setOutput(mix.output);
      }
      cleanups.push(
        connection.subscribe(channelId, (e) => {
          if (e.type !== "call.presence" || e.channelId !== channelId) return;
          if (e.userId !== userId) room.observe(e);
          else if (!e.orbis?.length || e.state === "leave") room.observe({ ...e, name: otherDevice });
        }),
        connection.onUserEvent((event) => {
          if (event.type !== "call.signal") return;
          const s = event as Signal;
          if (s.channelId === channelId) room.signal(s);
        }),
      );
      await room.start();
      if (!closed) setRoom(room);
    })().catch(lost);
    return stop;
  }, [id, connection, channelId, orgId, userId, context, otherDevice]);
  useEffect(() => {
    session.current?.mute(!muted);
  }, [muted]);
  useEffect(() => {
    session.current?.speaker(speakerId);
  }, [speakerId]);
  async function toggle(kind: "camera" | "screen") {
    if (!room || busy || room !== session.current) return;
    setBusy(true);
    setError("");
    try {
      if (kind === "camera") {
        await room.camera(!camera);
        if (session.current === room) setCamera(!camera);
      } else {
        await room.share(!screen);
        if (session.current === room) setScreen(!screen);
      }
    } catch {
      if (session.current === room)
        setError(
          kind === "camera"
            ? t("Could not access the camera.", "Não foi possível acessar a câmera.")
            : t("Screen sharing was canceled or unavailable.", "Compartilhamento cancelado ou indisponível."),
        );
    } finally {
      if (session.current === room) setBusy(false);
    }
  }
  return {
    room,
    people,
    output,
    say: (agentId: string, text: string, mixed?: boolean) => session.current?.shareReply(agentId, text, mixed),
    guests:
      id && room ? (
        <div className="ovc-guests">
          <div className="ovc-media-controls">
            <button type="button" disabled={busy || screen} aria-pressed={camera} onClick={() => void toggle("camera")}>
              {camera ? t("Stop video", "Desligar câmera") : t("Start video", "Ligar câmera")}
            </button>
            {typeof navigator.mediaDevices?.getDisplayMedia === "function" && (
              <button type="button" disabled={busy} aria-pressed={screen} onClick={() => void toggle("screen")}>
                {screen ? t("Stop sharing", "Parar compartilhamento") : t("Share screen", "Compartilhar tela")}
              </button>
            )}
          </div>
          {error && <small role="alert">{error}</small>}
          {screen && <small role="status">{t("Sharing your screen", "Compartilhando sua tela")}</small>}
          {camera && (
            <span className="ovc-guest">
              <Preview stream={room.local} name={t("You", "Você")} />
              {t("You", "Você")}
            </span>
          )}
          {people.map((p) => (
            <Guest quiet={quiet} key={keyOf(p.presence)} peer={p} />
          ))}
          {notes.map((n, i) => (
            <small key={n + String(i)}>{n}</small>
          ))}
        </div>
      ) : null,
  };
}
