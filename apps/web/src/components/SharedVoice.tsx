import { useEffect, useRef, useState } from "react";
import { useRealtimeConnection } from "@/realtime/context";
import { PersonAvatar } from "./AgentAvatar";
import { keyOf, type Participant, type Signal } from "./call-peer";
import { CallSession } from "./call-session";

function Guest({ peer, quiet }: { peer: Participant; quiet: boolean }) {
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
      <PersonAvatar id={peer.presence.userId} name={peer.presence.name} size="sm" />
      {peer.presence.name}
      <audio ref={audio} muted={quiet} autoPlay>
        <track kind="captions" />
      </audio>
      {blocked && (
        <button
          type="button"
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
  onError,
}: {
  id?: string;
  channelId: string;
  orgId: string;
  userId: string;
  muted: boolean;
  quiet: boolean;
  speakerId?: string;
  onError: () => void;
}) {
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
        },
        (text) => write((entries) => [...entries.slice(-4), text]),
        id,
      );
      session.current = room;
      cleanups.push(
        connection.subscribe(channelId, (e) => {
          if (e.type === "call.presence" && e.channelId === channelId && e.userId !== userId) room.observe(e);
        }),
        connection.onUserEvent((event) => {
          if (event.type !== "call.signal") return;
          const s = event as Signal;
          if (s.channelId === channelId && s.userId !== userId) room.signal(s);
        }),
      );
      await room.start();
    })().catch(lost);
    return stop;
  }, [id, connection, channelId, orgId, userId]);
  useEffect(() => {
    session.current?.mute(!muted);
  }, [muted]);
  useEffect(() => {
    session.current?.speaker(speakerId);
  }, [speakerId]);
  return {
    say: (agentId: string, text: string) => session.current?.shareReply(agentId, text),
    guests:
      id && people.length > 0 ? (
        <div className="ovc-guests">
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
