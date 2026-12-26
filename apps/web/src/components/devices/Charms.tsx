import { charmError, cleanCharmCode, useCharms } from "@cyryx-orbit/client/lib/charms";
import { Button, normalizeAppearance, productNames } from "@cyryx-orbit/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import "./charms.css";

type Agent = { id: string; name: string; color: string; orbi?: string | null };
type State = "idle" | "connecting" | "ready" | "listening" | "waiting" | "speaking";
function pcm24(b: AudioBuffer) {
  const samples = b.getChannelData(0);
  const out = new Int16Array(Math.min(samples.length, 720000));
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-32768, Math.min(32767, (samples[i] ?? 0) * 32768));
  return out;
}

export function Charms({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation();
  const [expanded, show] = useState(false);
  const { all, change, error, refresh } = useCharms(orgId, expanded);
  const [name, rename] = useState<string>(productNames.charmFull);
  const [code, setCode] = useState("");
  const [agents, team] = useState<Agent[]>([]);
  const [index, pick] = useState(0);
  const [state, phase] = useState<State>("idle");
  const [reply, answer] = useState("");
  const [notice, warn] = useState("");
  const [muted, mute] = useState(false);
  const channel = useRef<WebSocket | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const at = useRef(0);
  const recorder = useRef<MediaRecorder | null>(null);
  const held = useRef(false);
  const seq = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const pos = useRef(0);
  const agent = agents[index];
  const busy = state === "listening" || state === "waiting" || state === "speaking";

  function unlock() {
    if (!audio.current) audio.current = new AudioContext({ sampleRate: 24000 });
    void audio.current.resume();
    return audio.current;
  }
  const stopAudio = useCallback(() => {
    held.current = false;
    seq.current++;
    window.clearTimeout(timer.current);
    const rec = recorder.current;
    recorder.current = null;
    if (rec) {
      rec.onstop = null;
      rec.stream.getTracks().forEach((track) => {
        track.stop();
      });
    }
    void audio.current?.close();
    audio.current = null;
    at.current = 0;
  }, []);
  const disconnect = useCallback(() => {
    stopAudio();
    const ws = channel.current;
    channel.current = null;
    ws?.close();
  }, [stopAudio]);
  useEffect(() => disconnect, [disconnect]);
  function virtual() {
    disconnect();
    unlock();
    phase("connecting");
    warn("");
    answer("");
    mute(false);
    team([]);
    pick(0);
    const url = new URL("/api/charm/v1/socket", window.location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(url);
    channel.current = ws;
    ws.binaryType = "arraybuffer";
    ws.onclose = () => {
      if (channel.current !== ws) return;
      disconnect();
      phase("idle");
      team([]);
      warn("offline");
      void refresh();
    };
    ws.onmessage = ({ data }) => {
      if (channel.current !== ws) return;
      if (data instanceof ArrayBuffer) {
        const ctx = audio.current;
        if (!ctx || !data.byteLength) return;
        const samples = new Int16Array(data);
        const buffer = ctx.createBuffer(1, samples.length, 24000);
        const plane = buffer.getChannelData(0);
        for (let i = 0; i < samples.length; i++) plane[i] = (samples[i] ?? 0) / 32768;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        const when = Math.max(ctx.currentTime + 0.04, at.current);
        src.start(when);
        at.current = when + buffer.duration;
        return;
      }
      const frame = JSON.parse(data);
      switch (frame.type) {
        case "pair":
          change.mutate(
            { name: t("devices.charm.virtual"), code: frame.code, language: i18n.language },
            { onError: () => ws.close() },
          );
          break;
        case "agent":
          team((prev) => prev.concat(frame));
          break;
        case "ready":
          phase("ready");
          mute(!frame.sound);
          break;
        case "reply":
          answer(frame.text);
          phase("speaking");
          break;
        case "done": {
          mute(!frame.sound);
          const left = at.current - (audio.current?.currentTime ?? 0);
          timer.current = window.setTimeout(() => phase("ready"), Math.max(0, left * 1000));
          break;
        }
        case "error":
          warn(frame.reason);
          phase("ready");
          break;
        case "cancelled":
          phase("ready");
          break;
        case "ring": {
          const ctx = audio.current;
          if (!ctx) break;
          const osc = ctx.createOscillator(),
            gain = ctx.createGain();
          osc.frequency.value = 880;
          gain.gain.value = 0.06;
          osc.connect(gain).connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.6);
          break;
        }
      }
    };
  }
  function release() {
    held.current = false;
    window.clearTimeout(timer.current);
    if (recorder.current?.state === "recording") recorder.current.stop();
  }
  function cancel() {
    const active = state;
    stopAudio();
    if (channel.current?.readyState === 1 && (active === "waiting" || active === "speaking"))
      channel.current.send(JSON.stringify({ type: "cancel" }));
    phase("ready");
  }
  async function begin() {
    const ws = channel.current;
    if (!agent || !ws || ws.readyState !== 1 || held.current || state !== "ready") return;
    const n = ++seq.current;
    held.current = true;
    warn("");
    answer("");
    phase("listening");
    let stream: MediaStream | undefined;
    try {
      const ctx = unlock();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      });
      if (!held.current || n !== seq.current || ws !== channel.current) {
        stream.getTracks().forEach((track) => {
          track.stop();
        });
        if (n === seq.current) phase("ready");
        return;
      }
      const rec = new MediaRecorder(stream);
      recorder.current = rec;
      const parts: Blob[] = [];
      rec.ondataavailable = (ev) => parts.push(ev.data);
      rec.onerror = () => {
        if (n === seq.current) {
          stopAudio();
          warn("mic");
          phase("ready");
        }
      };
      rec.onstop = async () => {
        rec.stream.getTracks().forEach((track) => {
          track.stop();
        });
        recorder.current = null;
        if (n !== seq.current) return;
        phase("waiting");
        try {
          const buffer = await ctx.decodeAudioData(await new Blob(parts, { type: rec.mimeType }).arrayBuffer());
          if (n !== seq.current || ws !== channel.current) return;
          const pcm = pcm24(buffer);
          if (pcm.length < 7200) {
            warn("silent");
            phase("ready");
            return;
          }
          ws.send(JSON.stringify({ type: "begin", agent: agent.id, codec: "pcm" }));
          for (let i = 0; i < pcm.length; i += 3840) ws.send(pcm.subarray(i, i + 3840));
          ws.send(JSON.stringify({ type: "finish" }));
        } catch {
          if (n === seq.current) {
            warn("silent");
            phase("ready");
          }
        }
      };
      rec.start();
      timer.current = window.setTimeout(release, 30000);
    } catch {
      stream?.getTracks().forEach((track) => {
        track.stop();
      });
      if (n === seq.current) {
        held.current = false;
        phase("ready");
        warn("mic");
      }
    }
  }
  const move = (delta: number) => {
    if (!busy && agents.length) {
      pick((index + delta + agents.length) % agents.length);
      answer("");
      warn("");
    }
  };
  return (
    <section className="oc-settings">
      <button
        className="oc-heading"
        type="button"
        aria-expanded={expanded}
        onClick={() => {
          if (expanded) {
            disconnect();
            phase("idle");
            team([]);
            answer("");
            warn("");
          }
          show(!expanded);
        }}
      >
        <span>{productNames.charmFull}</span>
        <span aria-hidden="true">{expanded ? "−" : "+"}</span>
      </button>
      {expanded && (
        <div className="oc-grid">
          <div>
            <p>{t("devices.charm.notice")}</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length === 6 && name.trim())
                  change.mutate({ name, code, language: i18n.language }, { onSuccess: () => setCode("") });
              }}
            >
              <label>
                {t("devices.charm.name")}
                <input maxLength={48} required value={name} onChange={(e) => rename(e.target.value)} />
              </label>
              <label>
                {t("devices.charm.code")}
                <input
                  autoComplete="off"
                  required
                  value={code}
                  placeholder={`${t("devices.charm.code")} · ABCDEF`}
                  onChange={(e) => setCode(cleanCharmCode(e.target.value))}
                />
              </label>
              <Button type="submit" variant="primary" disabled={code.length !== 6 || !name.trim() || change.isPending}>
                {t("devices.charm.pair")}
              </Button>
            </form>
            {error ? <p role="alert">{t(charmError(error))}</p> : null}
            {all.map((item) => (
              <div key={item.id} className="oc-row">
                <strong>
                  {item.name} · {new Date(item.expires).toLocaleTimeString(i18n.language)}
                </strong>
                <Button size="sm" onClick={() => change.mutate({ id: item.id, action: "ring" })}>
                  {t("devices.charm.find")}
                </Button>
                <Button size="sm" onClick={() => change.mutate({ id: item.id, action: "remove" })}>
                  {t("devices.charm.remove")}
                </Button>
              </div>
            ))}
          </div>
          <div className="oc-shell">
            <div className="oc-screen" data-phase={state}>
              <div className="oc-brand">
                {productNames.app.toUpperCase()} <span>✦</span> {productNames.charm.toUpperCase()}
              </div>
              <div
                className="oc-sky"
                onPointerDown={(e) => {
                  pos.current = e.clientX;
                }}
                onPointerUp={(e) => {
                  const d = e.clientX - pos.current;
                  if (Math.abs(d) > 36) move(d > 0 ? -1 : 1);
                }}
              >
                {reply ? (
                  <p>{reply}</p>
                ) : agent ? (
                  <AgentAvatar
                    name={agent.name}
                    size="xl"
                    appearance={normalizeAppearance(agent)}
                    navigator={agent.orbi === "kepler"}
                    running={state === "waiting"}
                  />
                ) : (
                  <span className="oc-planet" aria-hidden="true" />
                )}
              </div>
              {agent && (
                <div className="oc-select">
                  <button
                    type="button"
                    disabled={busy || agents.length < 2}
                    onClick={() => move(-1)}
                    aria-label={agents[(index + agents.length - 1) % agents.length]?.name}
                  >
                    ‹
                  </button>
                  <strong>{agent.name}</strong>
                  <button
                    type="button"
                    disabled={busy || agents.length < 2}
                    onClick={() => move(1)}
                    aria-label={agents[(index + 1) % agents.length]?.name}
                  >
                    ›
                  </button>
                </div>
              )}
              <div role="status">
                {notice
                  ? t(charmError(notice))
                  : state === "listening"
                    ? t("devices.charm.listen")
                    : state === "waiting"
                      ? t("devices.charm.wait")
                      : muted
                        ? t("devices.charm.muted")
                        : ""}
              </div>
              {state === "idle" ? (
                <button type="button" className="oc-mic" onClick={virtual}>
                  {t("devices.charm.virtual")}
                </button>
              ) : state === "speaking" || state === "waiting" ? (
                <button type="button" className="oc-mic" onClick={cancel}>
                  {t("devices.charm.stop")}
                </button>
              ) : (
                <button
                  type="button"
                  className="oc-mic"
                  disabled={!agent || state === "connecting"}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.currentTarget.setPointerCapture(e.pointerId);
                    void begin();
                  }}
                  onPointerUp={release}
                  onPointerCancel={cancel}
                  onLostPointerCapture={() => {
                    if (held.current) cancel();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === " " || e.key === "Enter") {
                      e.preventDefault();
                      if (!e.repeat) void begin();
                    } else if (e.key === "Escape") cancel();
                  }}
                  onKeyUp={(e) => {
                    if (e.key === " " || e.key === "Enter") release();
                  }}
                  onContextMenu={(e) => e.preventDefault()}
                  onBlur={() => {
                    if (held.current) cancel();
                  }}
                >
                  {state === "connecting" ? "…" : t("devices.charm.hold")}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
