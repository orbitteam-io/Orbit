import { Icon } from "@cyryx-orbit/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useRealtimeConnection } from "@/realtime/context";
import { ActorAvatar } from "./AgentAvatar";
import { keyOf, type Presence } from "./call-peer";
import "./channel-voice.css";

type Entry = { event: Presence; seen: number };
type Member = { id: string; type: "person" | "agent"; name: string; speaking?: boolean };
export function voiceSnapshot(rows: Map<string, Entry>, now: number) {
  const people = new Map<string, Member>();
  const orbis = new Map<string, Member>();
  let start = now;
  for (const [key, { event: e, seen }] of rows) {
    if (now - seen >= 25000 || e.state === "leave") {
      rows.delete(key);
      continue;
    }
    start = Math.min(start, e.startedAt ?? seen);
    people.set(e.userId, { id: e.userId, type: "person", name: e.name });
    for (const a of e.orbis ?? [])
      orbis.set(a.agentId, {
        id: a.agentId,
        type: "agent",
        name: a.name,
        speaking: e.speakerId === a.agentId || orbis.get(a.agentId)?.speaking,
      });
  }
  return { start, members: [...people.values(), ...orbis.values()] };
}

function useVoice(channelId: string) {
  const connection = useRealtimeConnection();
  const [state, set] = useState<{ channelId: string; start: number; members: Member[] }>();
  useEffect(() => {
    set(undefined);
    if (!connection) return;
    const rows = new Map<string, Entry>();
    const flush = () => set({ channelId, ...voiceSnapshot(rows, Date.now()) });
    let timer: ReturnType<typeof setInterval> | undefined;
    const off = connection.subscribe(channelId, (e) => {
      if (e.type !== "call.presence" || e.channelId !== channelId) return;
      const key = keyOf(e);
      if (e.state === "leave") rows.delete(key);
      else
        rows.set(key, {
          event: { ...e, startedAt: e.startedAt ?? rows.get(key)?.event.startedAt ?? Date.now() },
          seen: Date.now(),
        });
      flush();
      if (!timer)
        timer = setInterval(() => {
          if (rows.size) flush();
          else {
            clearInterval(timer);
            timer = undefined;
          }
        }, 5000);
    });
    const status = connection.onStatus((s) => {
      if (s !== "open") {
        rows.clear();
        set(undefined);
      }
    });
    return () => {
      clearInterval(timer);
      off();
      status();
    };
  }, [connection, channelId]);
  return state?.channelId === channelId && state.members.length ? state : undefined;
}
function Timer({ start }: { start: number }) {
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - start) / 1000));
  return (
    <time>
      {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
    </time>
  );
}
function Face({ member: m }: { member: Member }) {
  return (
    <span className="ovc-face" data-speaking={m.speaking || undefined} title={m.name}>
      <ActorAvatar actor={{ id: m.id, type: m.type }} name={m.name} size="sm" />
    </span>
  );
}
export function VoiceRoster({ channelId }: { channelId: string }) {
  const call = useVoice(channelId);
  const pt = useTranslation().i18n.language.startsWith("pt");
  if (!call) return null;
  return (
    <ul className="ovc-roster" aria-label={pt ? "Na chamada" : "In the call"}>
      {call.members.map((m) => (
        <li key={m.type + m.id} data-speaking={m.speaking || undefined}>
          <Face member={m} />
          <span>{m.name}</span>
        </li>
      ))}
    </ul>
  );
}
export function VoiceBanner({ channelId, join, active }: { channelId: string; join: () => void; active: boolean }) {
  const call = useVoice(channelId);
  const pt = useTranslation().i18n.language.startsWith("pt");
  if (!call) return null;
  return (
    <div className="ovc-banner">
      <div>
        <strong>{pt ? "Chamada em andamento" : "Call in progress"}</strong>
        <Timer start={call.start} />
      </div>
      <span className="ovc-stack">
        {call.members.slice(0, 6).map((m) => (
          <Face member={m} key={m.type + m.id} />
        ))}
        {call.members.length > 6 && <small>+{call.members.length - 6}</small>}
      </span>
      <button type="button" onClick={join}>
        <Icon name="phone" size={16} />
        {active ? (pt ? "Voltar" : "Return") : pt ? "Entrar" : "Join"}
      </button>
    </div>
  );
}
