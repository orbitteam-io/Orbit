import { CallPeer, keyOf, type Participant, type Presence, type Signal, SignalInbox } from "./call-peer";

export async function callRequest<T>(url: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(url, {
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal,
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw Error(String(response.status));
  return (await response.json()) as T;
}
// Only this page knows its local sessions. Other tabs and phones have their own devices.
const localDevices = new Set<string>();
export function localCallDevice(device: string) {
  return localDevices.has(device);
}
export class CallSession {
  outgoing?: MediaStream;
  private allowed = new Set<string>();
  allowOrbis(ids: string[]) {
    this.allowed = new Set(ids);
    for (const [id, { peer, presence }] of this.peers)
      peer.allowOrbis(this.allowed.has(id) && !!presence.orbis?.length);
  }
  private device = crypto.randomUUID();
  private startedAt = Date.now();
  private speakerId?: string;
  speaker(id?: string) {
    if (this.speakerId === id || !this.orbiCallId || this.closed) return;
    this.speakerId = id;
    this.pulse();
  }
  private peers = new Map<string, { peer: CallPeer; presence: Presence; seen: number }>();
  private ice?: RTCIceServer[];
  private early: Presence[] = [];
  private signals: { s: Signal; payload: string }[] = [];
  private inbox = new SignalInbox();
  private timer?: ReturnType<typeof setInterval>;
  private closed = false;
  private controller = new AbortController();
  private switching = false;
  private screen?: MediaStreamTrack;
  private cameraTrack?: MediaStreamTrack;
  private lastAck = Date.now();
  private changed = () => {
    if (!this.closed)
      this.update(
        [...this.peers.values()].map(({ peer, presence }) => ({
          stream: peer.stream,
          listening: peer.listening,
          presence,
          state: peer.pc.connectionState,
        })),
      );
  };
  constructor(
    private url: string,
    readonly local: MediaStream,
    private update: (peers: Participant[]) => void,
    private report: (message: "left" | "error" | "screen") => void,
    private line: (text: string) => void,
    private orbiCallId?: string,
    private reply?: (name: string, text: string, voice: number, mixed: boolean) => void,
  ) {
    this.cameraTrack = local.getVideoTracks()[0];
  }
  private presence(state: Presence["state"]) {
    return callRequest<{ iceServers: RTCIceServer[] }>(
      this.url,
      {
        action: "presence",
        startedAt: this.startedAt,
        orbiCallId: this.orbiCallId,
        speakerId: this.speakerId,
        state,
        device: this.device,
        mic: this.local.getAudioTracks()[0]?.enabled === true,
        camera: !!(this.screen || this.cameraTrack?.enabled),
      },
      state === "leave" ? undefined : this.controller.signal,
    );
  }
  private pulse = () => {
    if (this.closed) return;
    const now = Date.now();
    if (now - this.lastAck > 25000) {
      this.stop();
      this.report("left");
      return;
    }
    for (const [key, p] of this.peers) if (now - p.seen > 25000) this.remove(key);
    void this.presence("active")
      .then(() => {
        this.lastAck = Date.now();
      })
      .catch(() => {
        if (!this.closed) {
          this.stop();
          this.report("left");
        }
      });
  };
  async start() {
    localDevices.add(this.device);
    const config = await this.presence("join").catch((error) => {
      localDevices.delete(this.device);
      throw error;
    });
    if (this.closed) return;
    this.ice = config.iceServers;
    for (const p of this.early.splice(0)) this.observe(p);
    this.timer = setInterval(this.pulse, 8000);
  }
  private remove(id: string) {
    this.peers.get(id)?.peer.close();
    this.peers.delete(id);
    this.changed();
  }
  observe(p: Presence) {
    if (this.closed || p.device === this.device) return;
    if (!this.ice) {
      if (this.early.length < 60) this.early.push(p);
      return;
    }
    const id = keyOf(p);
    if (p.state === "leave") {
      this.remove(id);
      return;
    }
    const previous = this.peers.get(id);
    if (previous) {
      previous.seen = Date.now();
      previous.presence = p;
      this.changed();
      return;
    }
    // A device UUID is chosen by a client. Only the authenticated person can reserve a slot.
    if ([...this.peers.values()].some((row) => row.presence.userId === p.userId)) return;
    if (this.peers.size >= 7) {
      this.report("error");
      return;
    }
    const fail = () => {
      if (!this.closed && this.peers.has(id)) this.report("error");
    };
    const peer = new CallPeer(
      this.outgoing ?? this.local,
      this.ice,
      this.device < p.device,
      async (kind, payload) => {
        if (!this.closed)
          await callRequest(
            this.url,
            { action: "signal", device: this.device, recipient: p.userId, target: p.device, kind, payload },
            this.controller.signal,
          );
      },
      this.changed,
      (text) => this.line(`${p.name} · ${text}`),
      fail,
      (agentId, text, mixed) => {
        const orbis = this.peers.get(id)?.presence.orbis;
        const index = orbis?.findIndex((a) => a.agentId === agentId) ?? -1;
        const agent = orbis?.[index];
        if (!this.closed && agent) this.reply?.(agent.name, text, index, mixed);
      },
    );
    if (this.allowed.has(id) && p.orbis?.length) peer.allowOrbis(true);
    this.peers.set(id, { peer, presence: p, seen: Date.now() });
    if (this.screen) void peer.camera(this.screen).catch(fail);
    else if (this.outgoing && this.cameraTrack) void peer.camera(this.cameraTrack).catch(fail);
    for (const item of this.signals.filter((e) => keyOf(e.s) === id)) peer.signal(item.s.kind, item.payload, fail);
    this.signals = this.signals.filter((e) => keyOf(e.s) !== id);
    this.changed();
    if (p.state === "join") this.pulse();
  }
  signal(s: Signal) {
    if (s.target !== this.device || this.closed) return;
    const payload = this.inbox.read(s);
    if (!payload) return;
    const p = this.peers.get(keyOf(s));
    if (p)
      p.peer.signal(s.kind, payload, () => {
        if (!this.closed) this.report("error");
      });
    else if (this.signals.length < 60) this.signals.push({ s, payload });
  }
  mute(enabled: boolean) {
    for (const track of this.local.getAudioTracks()) track.enabled = enabled;
    this.pulse();
  }
  private async replaceVideo(track: MediaStreamTrack | null) {
    try {
      await Promise.all([...this.peers.values()].map(({ peer }) => peer.camera(track)));
    } catch (error) {
      // A subset of senders may already be live. End capture before reporting failure.
      this.stop();
      this.report("left");
      throw error;
    }
  }
  async camera(on: boolean) {
    if (this.switching || this.closed || this.screen) throw new Error("Video unavailable");
    this.switching = true;
    try {
      await this.setCamera(on);
    } finally {
      this.switching = false;
    }
  }
  private async setCamera(on: boolean) {
    if (on && !this.cameraTrack) {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true });
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error("Camera unavailable");
      if (this.closed) {
        track.stop();
        return;
      }
      this.local.addTrack(track);
      this.cameraTrack = track;
    }
    if (this.cameraTrack) this.cameraTrack.enabled = on;
    await this.replaceVideo(on ? (this.cameraTrack ?? null) : null);
    if (!on && this.cameraTrack) {
      this.cameraTrack.stop();
      this.local.removeTrack(this.cameraTrack);
      this.cameraTrack = undefined;
    }
    this.pulse();
  }
  async share(on: boolean) {
    if (this.switching || this.closed) throw new Error("Screen unavailable");
    this.switching = true;
    try {
      await this.setScreen(on);
    } finally {
      this.switching = false;
    }
  }
  private async setScreen(on: boolean) {
    if (on) {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const track = stream.getVideoTracks()[0];
      if (!track) throw new Error("Display unavailable");
      if (this.closed) {
        track.stop();
        return;
      }
      this.screen = track;
      track.onended = () => {
        if (this.screen !== track || this.closed) return;
        void this.setScreen(false).catch(() => this.report("error"));
        this.report("screen");
      };
    } else {
      this.screen?.stop();
      this.screen = undefined;
    }
    await this.replaceVideo(this.screen ?? this.cameraTrack ?? null);
    if (on && !this.screen) throw new Error("Screen capture ended");
    this.pulse();
  }
  shareReply(id: string, text: string, mixed = false) {
    if (!this.orbiCallId || this.closed) return;
    for (const { peer } of this.peers.values()) peer.reply(id, text, mixed);
  }
  caption(text: string) {
    for (const { peer } of this.peers.values()) peer.caption(text);
  }
  stop() {
    if (this.closed) return;
    this.closed = true;
    localDevices.delete(this.device);
    clearInterval(this.timer);
    this.controller.abort();
    for (const p of this.peers.values()) p.peer.close();
    this.peers.clear();
    this.screen?.stop();
    for (const track of this.local.getTracks()) track.stop();
    void this.presence("leave").catch(() => {});
  }
}
