import type { ChannelEvent } from "@cyryx-orbit/client";
export type Presence = Extract<ChannelEvent, { type: "call.presence" }>;
export type Signal = {
  type: "call.signal";
  channelId: string;
  userId: string;
  target: string;
  device: string;
  kind: "offer" | "answer" | "candidate";
  id: string;
  i: number;
  count: number;
  data: string;
};
export const keyOf = (p: { userId: string; device: string }) => JSON.stringify([p.userId, p.device]);
export class SignalInbox {
  private rows = new Map<string, { pieces: string[]; time: number }>();
  read(s: Signal) {
    const now = Date.now();
    for (const [id, row] of this.rows) if (now - row.time > 15000) this.rows.delete(id);
    if (
      !Number.isInteger(s.i) ||
      !Number.isInteger(s.count) ||
      s.i < 0 ||
      s.count > 40 ||
      s.i >= s.count ||
      s.data.length > 5000
    )
      return;
    const k = keyOf(s) + s.id;
    if (!this.rows.has(k) && this.rows.size >= 64) return;
    const row = this.rows.get(k) ?? { pieces: Array<string>(s.count).fill(""), time: now };
    if (row.pieces.length !== s.count) return;
    row.pieces[s.i] = s.data;
    this.rows.set(k, row);
    if (!row.pieces.every(Boolean)) return;
    this.rows.delete(k);
    return new TextDecoder().decode(Uint8Array.from(atob(row.pieces.join("")), (ch) => ch.charCodeAt(0)));
  }
}
export type Participant = {
  listening?: boolean;
  presence: Presence;
  stream: MediaStream;
  state: RTCPeerConnectionState;
};
export class CallPeer {
  readonly pc: RTCPeerConnection;
  readonly stream = new MediaStream();
  listening = false;
  private permission = false;
  allowOrbis(value: boolean) {
    this.permission = value;
    if (this.notes?.readyState === "open") this.notes.send("orbi.listen:" + Number(value));
  }
  private video?: RTCRtpSender;
  private requested: MediaStreamTrack | null;
  private pending: RTCIceCandidateInit[] = [];
  private notes?: RTCDataChannel;
  private queued: string[] = [];
  private tasks = Promise.resolve();
  constructor(
    local: MediaStream,
    iceServers: RTCIceServer[],
    offerer: boolean,
    send: (kind: Signal["kind"], payload: string) => Promise<void>,
    update: () => void,
    line: (text: string) => void,
    fail: () => void,
    reply?: (id: string, text: string, mixed: boolean) => void,
  ) {
    const pc = new RTCPeerConnection({ iceServers });
    this.pc = pc;
    pc.onconnectionstatechange = update;
    pc.ontrack = (e) => {
      this.stream.addTrack(e.track);
      update();
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) void send("candidate", JSON.stringify(e.candidate.toJSON())).catch(fail);
    };
    this.requested = local.getVideoTracks()[0] ?? null;
    if (offerer) {
      pc.addTransceiver(local.getAudioTracks()[0] ?? "audio", { direction: "sendrecv", streams: [local] });
      this.video = pc.addTransceiver(local.getVideoTracks()[0] ?? "video", {
        direction: "sendrecv",
        streams: [local],
      }).sender;
    }
    const receive = (channel: RTCDataChannel) => {
      if (this.notes || channel.label !== "notes") {
        channel.close();
        return;
      }
      this.notes = channel;
      const flush = () => {
        if (channel.readyState === "open") for (const text of this.queued.splice(0)) channel.send(text);
      };
      channel.onclose = () => {
        this.listening = false;
        update();
      };
      channel.onopen = () => {
        if (this.permission) this.allowOrbis(true);
        flush();
      };
      if (channel.readyState === "open" && this.permission) this.allowOrbis(true);
      flush();
      channel.onmessage = (e) => {
        if (typeof e.data !== "string") return;
        if (e.data === "orbi.listen:1" || e.data === "orbi.listen:0") {
          this.listening = e.data === "orbi.listen:1";
          update();
          return;
        }
        if (e.data.startsWith("orbi.reply:") && e.data.length <= 24000) {
          try {
            const data = JSON.parse(e.data.slice(11));
            if (typeof data?.id === "string" && typeof data?.text === "string" && data.text.trim())
              reply?.(data.id, data.text, data.mixed === true);
          } catch {
            /* Invalid peer messages are discarded. */
          }
        } else if (e.data.length <= 500) line(e.data);
      };
    };
    if (offerer) receive(pc.createDataChannel("notes"));
    else pc.ondatachannel = (e) => receive(e.channel);
    if (offerer)
      this.tasks = this.tasks
        .then(async () => {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await send("offer", offer.sdp ?? "");
        })
        .catch(fail);
    this.respond = async (sdp) => {
      await pc.setRemoteDescription({ type: "offer", sdp });
      // On the answering side the remote offer creates the transceivers.
      // Pre-allocating another pair leaves the negotiated senders empty.
      for (const slot of pc.getTransceivers()) {
        if (slot.receiver.track.kind === "audio") await slot.sender.replaceTrack(local.getAudioTracks()[0] ?? null);
        else {
          this.video = slot.sender;
          await slot.sender.replaceTrack(this.requested);
        }
        slot.direction = "sendrecv";
      }
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await send("answer", answer.sdp ?? "");
    };
  }
  private respond: (sdp: string) => Promise<void>;
  signal(kind: Signal["kind"], payload: string, fail: () => void) {
    const pc = this.pc;
    this.tasks = this.tasks
      .then(async () => {
        if (pc.signalingState === "closed") return;
        if (kind === "candidate") {
          const ice = JSON.parse(payload) as RTCIceCandidateInit;
          if (pc.remoteDescription) await pc.addIceCandidate(ice);
          else if (this.pending.length < 64) this.pending.push(ice);
          return;
        }
        if (kind === "offer") await this.respond(payload);
        else await pc.setRemoteDescription({ type: "answer", sdp: payload });
        for (const ice of this.pending.splice(0)) await pc.addIceCandidate(ice);
      })
      .catch(fail);
  }
  camera(track: MediaStreamTrack | null) {
    this.requested = track;
    return this.video?.replaceTrack(track) ?? Promise.resolve();
  }
  reply(id: string, text: string, mixed = false) {
    const packet = "orbi.reply:" + JSON.stringify({ id, mixed, text: text.slice(0, 11000) });
    if (packet.length > 24000) return;
    if (this.notes?.readyState === "open") this.notes.send(packet);
    else if (this.pc.connectionState === "connected" && this.queued.length < 10) this.queued.push(packet);
  }
  caption(text: string) {
    if (text.startsWith("orbi.")) text = " " + text;
    if (this.notes?.readyState === "open") this.notes.send(text.slice(0, 500));
    else if (this.pc.connectionState === "connected" && this.queued.length < 10) this.queued.push(text.slice(0, 500));
  }
  close() {
    this.queued = [];
    if (this.notes) {
      this.notes.onclose = null;
      this.notes.onmessage = null;
      this.notes.close();
    }
    this.pc.onconnectionstatechange = null;
    this.pc.close();
  }
}
