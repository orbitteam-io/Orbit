import { Icon } from "@cyryx-orbit/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { speakTurn } from "@/lib/orbi-call-audio";
import { useRealtimeConnection } from "@/realtime/context";
import { CallNotes } from "./CallNotes";
import { keyOf, type Participant, type Signal } from "./call-peer";
import { CallSession, localCallDevice } from "./call-session";
import { Handset, OrbiCallButton, useOrbiCallsEnabled } from "./OrbiCallHost";
import { useOrg } from "./org-context";
import "./conversation-call.css";

function Tile({
  stream,
  name,
  muted = false,
  video,
}: {
  stream: MediaStream;
  name: string;
  muted?: boolean;
  video: boolean;
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLVideoElement>(null);
  const [blocked, retry] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    void el.play().catch(() => retry(true));
    return () => {
      el.srcObject = null;
    };
  }, [stream]);
  return (
    <div className="orbit-call-tile">
      <video ref={ref} muted={muted} autoPlay playsInline style={{ opacity: video ? 1 : 0 }}>
        <track kind="captions" />
      </video>
      {!video && <strong>{name.charAt(0).toUpperCase()}</strong>}
      {blocked && (
        <button
          type="button"
          aria-label={t("files.video.play")}
          onClick={() =>
            ref.current
              ?.play()
              .then(() => retry(false))
              .catch(() => {})
          }
        >
          <Icon name="play" />
        </button>
      )}
      <span>{name}</span>
    </div>
  );
}
export function ConversationCall({
  channelId,
  name,
  agents,
  buttonRef,
}: {
  channelId: string;
  name: string;
  agents?: string[];
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  const { org, me } = useOrg();
  const connection = useRealtimeConnection();
  const { i18n } = useTranslation();
  const pt = i18n.language.startsWith("pt");
  const t = (a: string, b: string) => (pt ? b : a);
  const url = `/api/app/organizations/${org.id}/channels/${channelId}/call`;
  const current = useRef<CallSession | undefined>(undefined);
  const serial = useRef(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, show] = useState(false);
  const [joining, wait] = useState(false);
  const [active, joined] = useState(false);
  const [mic, mute] = useState(true);
  const [camera, video] = useState(false);
  const [screen, sharing] = useState(false);
  const [peers, list] = useState<Participant[]>([]);
  const [error, warn] = useState("");
  const [hosts, setHosts] = useState<string[]>([]);
  const [permit, setPermit] = useState(true);
  const [authorized, setAuthorized] = useState<string[]>([]);
  const [ring, count] = useState(0);
  const [reply, setReply] = useState("");
  const voice = useRef<(() => void) | undefined>(undefined);
  const [notes, write] = useState("");
  const append = useCallback(
    (text: string) => write((before) => [before, text].filter(Boolean).join("\n").slice(0, 6000)),
    [],
  );
  const leave = useCallback(() => {
    serial.current++;
    voice.current?.();
    voice.current = undefined;
    setReply("");
    setAuthorized([]);
    setPermit(false);
    current.current?.stop();
    current.current = undefined;
    joined(false);
    wait(false);
    list([]);
    mute(true);
    video(false);
    sharing(false);
  }, []);
  useEffect(() => {
    if (!connection) return;
    const roster = new Map<string, { seen: number; host: boolean }>();
    const refresh = () => {
      for (const [id, { seen }] of roster) if (Date.now() - seen > 25000) roster.delete(id);
      setHosts([...roster].filter(([, v]) => v.host).map(([id]) => id));
      count(roster.size);
    };
    const timer = setInterval(refresh, 8000);
    const presence = connection.subscribe(channelId, (event) => {
      if (event.type !== "call.presence" || event.channelId !== channelId) return;
      const key = keyOf(event);
      const own = event.userId === me.user.id;
      if (own) {
        // A second device may join an explicit Orbi host, never an ordinary self-call.
        if (localCallDevice(event.device) || (!event.orbis?.length && !roster.has(key))) return;
        if (!roster.has(key) && event.state !== "leave") setPermit(false);
      }
      if (event.state === "leave") roster.delete(key);
      else roster.set(key, { seen: Date.now(), host: !!event.orbis?.length });
      refresh();
      current.current?.observe(
        own ? { ...event, name: pt ? "Você · outro dispositivo" : "You · other device" } : event,
      );
    });
    const signals = connection.onUserEvent((event) => {
      if (event.type !== "call.signal") return;
      const s = event as Signal;
      if (s.channelId === channelId) current.current?.signal(s);
    });
    const status = connection.onStatus((value) => {
      if (value !== "open" && current.current) {
        leave();
        warn(pt ? "Conexão interrompida. Entre novamente." : "Connection lost. Please rejoin.");
      }
    });
    window.addEventListener("pagehide", leave);
    return () => {
      clearInterval(timer);
      presence();
      signals();
      status();
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [connection, channelId, me.user.id, leave, pt]);
  useEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);
  const failure = t(
    "Could not connect. Check media permissions and network access.",
    "Não foi possível conectar. Confira as permissões de mídia e a rede.",
  );
  async function join(withVideo: boolean) {
    if (joining || current.current || connection?.status !== "open") {
      warn(failure);
      return;
    }
    const token = ++serial.current;
    wait(true);
    warn("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: withVideo,
      });
      if (token !== serial.current) {
        for (const tr of stream.getTracks()) tr.stop();
        return;
      }
      const room = new CallSession(
        url,
        stream,
        list,
        (kind) => {
          if (token !== serial.current) return;
          if (kind === "screen") {
            sharing(false);
            return;
          }
          if (kind === "left") leave();
          warn(failure);
        },
        append,
        undefined,
        (name, text, index, mixed) => {
          if (token !== serial.current) return;
          setReply(name + " · " + text);
          voice.current?.();
          if (mixed) return;
          voice.current = speakTurn(
            pt ? "pt" : "en",
            text,
            index,
            () => {},
            () => {},
          );
        },
      );
      if (permit) {
        room.allowOrbis(hosts);
        setAuthorized(hosts);
      }
      current.current = room;
      await room.start();
      if (token === serial.current) {
        video(withVideo);
        joined(true);
      }
    } catch {
      if (token === serial.current) {
        leave();
        warn(failure);
      }
    } finally {
      if (token === serial.current) wait(false);
    }
  }
  const room = current.current;
  const orbis = useOrbiCallsEnabled() && agents?.length && !ring && !open;
  const label = ring
    ? t(`Join call · ${ring}`, `Entrar na chamada · ${ring}`)
    : t("Voice or video call", "Chamada de voz ou vídeo");
  return (
    <>
      <button
        type="button"
        className="ac-btn ac-btn--ghost ac-btn--icon channel__icon orbit-call-toggle"
        style={orbis ? { display: "none" } : undefined}
        ref={buttonRef}
        data-live={ring > 0}
        title={label}
        aria-label={label}
        onClick={() => show(true)}
      >
        <Handset />
        {ring > 0 && <span>{ring}</span>}
      </button>
      {orbis && agents ? (
        <OrbiCallButton channel channelId={channelId} ids={agents} name={name} people={() => show(true)} />
      ) : null}
      {open &&
        createPortal(
          <dialog
            ref={dialog}
            className="orbit-call"
            aria-label={label}
            onClose={() => {
              leave();
              show(false);
            }}
            onCancel={(e) => {
              if (active || joining) e.preventDefault();
            }}
          >
            <header>
              <strong>{name}</strong>
              {!active && !joining && (
                <button type="button" onClick={() => dialog.current?.close()}>
                  {t("Close", "Fechar")}
                </button>
              )}
            </header>
            {hosts.length > 0 && (
              <label>
                <input
                  type="checkbox"
                  checked={permit && (!active || hosts.every((id) => authorized.includes(id)))}
                  disabled={joining}
                  onChange={(e) => {
                    setPermit(e.target.checked);
                    setAuthorized(e.target.checked ? hosts : []);
                    room?.allowOrbis(e.target.checked ? hosts : []);
                  }}
                />
                {t(
                  "Let Orbis transcribe my voice on Orbit and answer through the host’s plan. The host keeps the transcript.",
                  "Permitir que os Orbis transcrevam minha voz no Orbit e respondam pelo plano do anfitrião. A transcrição fica com o anfitrião.",
                )}
              </label>
            )}
            {active && room ? (
              <>
                <div className="orbit-call-grid">
                  <Tile name={t("You", "Você")} muted stream={room.local} video={camera} />
                  {peers.map((p) => (
                    <Tile
                      key={keyOf(p.presence)}
                      name={[
                        p.presence.name,
                        !p.presence.mic && t("Muted", "Sem áudio"),
                        p.state !== "connected" &&
                          (p.state === "failed" ? t("Failed", "Falha") : t("Connecting…", "Conectando…")),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      stream={p.stream}
                      video={p.presence.camera}
                    />
                  ))}
                </div>
                {!peers.length && <p role="status">{t("Waiting for others to join…", "Aguardando outras pessoas…")}</p>}
                {reply && (
                  <div className="ovc-answer" aria-live="polite">
                    {reply}
                  </div>
                )}
                <div className="orbit-call-actions">
                  <button
                    type="button"
                    aria-pressed={mic}
                    onClick={() => {
                      room.mute(!mic);
                      mute(!mic);
                    }}
                  >
                    {mic ? t("Mute", "Silenciar") : t("Unmute", "Ativar microfone")}
                  </button>
                  <button
                    type="button"
                    disabled={screen}
                    aria-pressed={camera}
                    onClick={() =>
                      room
                        .camera(!camera)
                        .then(() => {
                          if (current.current === room) video(!camera);
                        })
                        .catch(() => warn(failure))
                    }
                  >
                    {camera ? t("Stop video", "Desligar câmera") : t("Start video", "Ligar câmera")}
                  </button>
                  {typeof navigator.mediaDevices?.getDisplayMedia === "function" && (
                    <button
                      type="button"
                      aria-pressed={screen}
                      onClick={() =>
                        room
                          .share(!screen)
                          .then(() => {
                            if (current.current === room) sharing(!screen);
                          })
                          .catch(() => warn(failure))
                      }
                    >
                      {screen ? t("Stop sharing", "Parar compartilhamento") : t("Share screen", "Compartilhar tela")}
                    </button>
                  )}
                  <button type="button" className="orbit-hangup" onClick={leave}>
                    {t("Leave", "Sair")}
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2>{label}</h2>
                <p>
                  {t(
                    "Up to 8 people. Media connects directly and may expose your IP address to other participants. Leaving this conversation ends your call.",
                    "Até 8 pessoas. A conexão direta de mídia pode expor seu endereço IP aos participantes. Sair da conversa encerra a chamada.",
                  )}
                </p>
                <div className="orbit-call-actions">
                  {joining ? (
                    <button type="button" onClick={leave}>
                      {t("Cancel", "Cancelar")}
                    </button>
                  ) : (
                    <>
                      <button type="button" onClick={() => join(false)}>
                        {t("Join with audio", "Entrar com áudio")}
                      </button>
                      <button type="button" onClick={() => join(true)}>
                        {t("Join with video", "Entrar com vídeo")}
                      </button>
                    </>
                  )}
                </div>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <CallNotes
              url={url}
              pt={pt}
              session={active ? room : undefined}
              notes={notes}
              write={write}
              append={append}
              mic={mic}
            />
          </dialog>,
          document.body,
        )}
    </>
  );
}
