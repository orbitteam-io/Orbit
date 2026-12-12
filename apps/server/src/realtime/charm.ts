import { randomInt } from "node:crypto";
import { and, type Database, eq, schema } from "@cyryx-orbit/db";
import {
  acceptVoiceClip,
  canTalkTo,
  closedRefusal,
  getAgent,
  getMessage,
  listAgents,
  listsAgentTo,
  openDm,
  readAloudText,
  requirePermission,
  speakerOf,
  ValidationError,
  voiceAllowed,
  voiceNeedsPlan,
  voiceOn,
} from "@cyryx-orbit/engine";
import { z } from "zod";
import { type AppDeps, allowedOrigins, requestOriginAllowed } from "../routes/app/context";
import { readAloudVoiceOf } from "../routes/app/read-aloud";
import { oggOpus, validPacket, wave24 } from "./charm-audio";

type Owner = { userId: string; orgId: string; name: string; language: string };
type Take = { agent: string; codec: "opus" | "pcm"; packets: Buffer[]; bytes: number; at: number };
export interface CharmData {
  kind: "charm";
  id: string;
  expires: number;
  code: string;
  owner?: Owner;
  timer?: ReturnType<typeof setTimeout>;
  take?: Take;
  work?: AbortController;
  allowed: Set<string>;
  interval: number;
  frames: number;
}
type Socket = Bun.ServerWebSocket<CharmData>;
const format = z.discriminatedUnion("type", [
  z.object({ type: z.literal("begin"), agent: z.uuid(), codec: z.enum(["opus", "pcm"]) }).strict(),
  z.object({ type: z.literal("finish") }).strict(),
  z.object({ type: z.literal("cancel") }).strict(),
]);
const SIX = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const newCode = () => Array.from({ length: 6 }, () => SIX[randomInt(SIX.length)]).join("");
const send = (s: Socket, data: object) => s.readyState === 1 && s.send(JSON.stringify(data)) !== 0;
const error = (s: Socket, reason: string) => send(s, { type: "error", reason });
const instances = new WeakMap<Database, ReturnType<typeof createCharms>>();
export function charmsFor(deps: AppDeps) {
  let service = instances.get(deps.db);
  if (!service) {
    service = createCharms(deps);
    instances.set(deps.db, service);
  }
  return service;
}

function createCharms(deps: AppDeps) {
  const { db, adapters } = deps;
  const pending = new Map<string, Socket>();
  const live = new Map<string, Socket>();
  const voice = deps.extras?.voice;
  const tts = readAloudVoiceOf(deps);
  const origins = allowedOrigins(deps.config);
  function close(s: Socket) {
    const d = s.data;
    if (pending.get(d.code) === s) pending.delete(d.code);
    live.delete(d.id);
    d.work?.abort();
    d.take = undefined;
    d.owner = undefined;
    clearTimeout(d.timer);
  }
  function end(s: Socket, why: string) {
    close(s);
    s.close(1000, why);
  }
  function expire(s: Socket, ms: number) {
    clearTimeout(s.data.timer);
    s.data.expires = Date.now() + ms;
    s.data.timer = setTimeout(() => end(s, "expired"), ms);
  }
  async function member(userId: string, orgId: string) {
    const m = await requirePermission(db, userId, orgId, "pair_computers");
    if (closedRefusal(m.standing)) throw new ValidationError("Workspace unavailable", "charm.closed");
    await requirePermission(db, userId, orgId, "post");
    return m;
  }
  async function eligible(owner: Owner, id: string) {
    const { userId, orgId } = owner;
    const m = await member(userId, orgId);
    const a = await getAgent(db, orgId, id);
    return a && !a.archivedAt && !a.operatorHoldAt && listsAgentTo(a, userId, m) && canTalkTo(a, userId, speakerOf(m));
  }
  async function claim(code: string, owner: Owner) {
    const { orgId, userId } = owner;
    const m = await member(userId, orgId);
    if (!(await adapters.rateLimiter.consume(`charm-claim:${userId}`, { limit: 6, windowMs: 60_000 })).allowed)
      return "rate_limited";
    const s = pending.get(code);
    if (!s) return "invalid_code";
    if (!voice || !(await voiceOn(voice, orgId)) || !voice.engines().length) return "voice.unavailable";
    if (await voiceNeedsPlan(db, orgId)) return "voice.plan";
    if (!(await voiceAllowed(voice, userId, orgId))) return "voice.limit";
    const agents = (await listAgents(db, userId, orgId))
      .filter((a) => !a.operatorHoldAt && listsAgentTo(a, userId, m) && canTalkTo(a, userId, speakerOf(m)))
      .map((a) => ({
        id: a.id,
        name: Array.from(a.name).slice(0, 32).join(""),
        color: a.appearance?.color ?? "sky",
        eyes: a.appearance?.eyes,
        accessory: a.appearance?.accessory,
        world: a.appearance?.world,
        orbi: a.builtin === "right_hand" ? "kepler" : (a.appearance?.orbi ?? null),
      }));
    if (!agents.length) return "no_agents";
    // Consume exactly once after all awaits, before disclosing the first agent.
    if (pending.get(code) !== s || s.readyState !== 1 || s.data.expires <= Date.now()) return "invalid_code";
    if ([...live.values()].filter((x) => x.data.owner?.userId === userId).length >= 5) return "limit";
    pending.delete(code);
    s.data.owner = owner;
    s.data.allowed = new Set(agents.map((a) => a.id));
    live.set(s.data.id, s);
    expire(s, 8 * 3600_000);
    for (const agent of agents) send(s, { type: "agent", ...agent });
    send(s, {
      type: "ready",
      id: s.data.id,
      language: owner.language,
      sound: !!tts?.streamPcm && tts.speaks(owner.language),
    });
    return null;
  }
  async function speak(s: Socket, owner: Owner, text: string, signal: AbortSignal) {
    const { language, userId } = owner;
    if (!tts?.streamPcm || !tts.speaks(language)) return false;
    if (!(await adapters.rateLimiter.consume(`read-aloud:${userId}`, { limit: 20, windowMs: 60_000 })).allowed)
      return false;
    const stream = await tts.streamPcm({ text, language }, signal);
    const reader = stream.getReader();
    let extra = Buffer.alloc(0),
      bytes = 0;
    const start = performance.now();
    try {
      while (!signal.aborted) {
        const part = await reader.read();
        if (part.done) break;
        const data = Buffer.concat([extra, part.value]);
        let pos = 0;
        while (pos + 1 < data.length) {
          const size = Math.min(1920, (data.length - pos) & ~1);
          // Keep the board's queue bounded even if the voice is faster than real time.
          const delay = bytes / 48 - (performance.now() - start) - 180;
          if (delay > 0) await Bun.sleep(delay);
          if (signal.aborted || s.readyState !== 1 || s.getBufferedAmount() > 192_000 || bytes >= 48_000 * 180)
            return false;
          if (s.sendBinary(data.subarray(pos, pos + size)) === 0) return false;
          pos += size;
          bytes += size;
        }
        extra = Buffer.from(data.subarray(pos));
      }
      return bytes > 0 && !extra.length;
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  async function turn(s: Socket, owner: Owner, take: Take, signal: AbortSignal) {
    const { orgId, userId, language } = owner;
    const { agent, codec, packets, bytes } = take;
    const durationMs = codec === "opus" ? packets.length * 20 : Math.floor(bytes / 48);
    if (durationMs < 300 || durationMs > 30000) return error(s, "voice.bad_duration");
    if (!(await adapters.rateLimiter.consume(`voice:${userId}`, { limit: 30, windowMs: 60_000 })).allowed)
      return error(s, "rate_limited");
    if (!voice?.engines().length) return error(s, "voice.unavailable");
    if (!(await eligible(owner, agent))) return end(s, "permission");
    if (signal.aborted) return;
    const dm = await openDm(db, userId, orgId, { agentId: agent }, { pubsub: adapters.pubsub });
    if (signal.aborted) return;
    const { clipId } = await acceptVoiceClip(voice, userId, orgId, dm.id, {
      audio: codec === "opus" ? oggOpus(packets) : wave24(Buffer.concat(packets)),
      contentType: codec === "opus" ? "audio/ogg" : "audio/wav",
      clientId: crypto.randomUUID(),
      durationMs,
      language: language.split("-")[0],
      peaks: [],
    });
    deps.wakeWorkers?.();
    if (signal.aborted) return;
    send(s, { type: "stored", clipId });
    const until = Date.now() + 120000;
    let trigger: string | null = null;
    const { voiceClips: v, agentRuns: r } = schema;
    while (Date.now() < until && !signal.aborted) {
      await Bun.sleep(350);
      if (signal.aborted) return;
      if (!trigger) {
        const [clip] = await db
          .select({ status: v.status, message: v.messageId, engine: v.engine })
          .from(v)
          .where(and(eq(v.id, clipId), eq(v.userId, userId), eq(v.orgId, orgId), eq(v.channelId, dm.id)));
        if (!clip || clip.status === "dropped") return error(s, "silent");
        if (!clip.message) continue;
        if (!clip.engine) return error(s, "transcription");
        trigger = clip.message;
      }
      const [run] = await db
        .select({ status: r.status, reply: r.replyMessageId })
        .from(r)
        .where(and(eq(r.orgId, orgId), eq(r.channelId, dm.id), eq(r.agentId, agent), eq(r.triggerMessageId, trigger)));
      if (!run || run.status === "queued" || run.status === "running") continue;
      if (signal.aborted) return;
      if (run.status === "waiting_approval" || run.status === "waiting_input") return error(s, "open_app");
      if (run.status !== "done" || !run.reply) return error(s, "no_reply");
      const reply = await getMessage(db, orgId, run.reply);
      if (!reply || reply.channelId !== dm.id || reply.authorAgentId !== agent || !(await eligible(owner, agent)))
        return end(s, "permission");
      const text = await readAloudText(db, userId, orgId, run.reply);
      if (signal.aborted) return;
      send(s, { type: "reply", text });
      const sound = await speak(s, owner, text, signal).catch(() => false);
      if (!signal.aborted) send(s, { type: "done", sound });
      return;
    }
    if (!signal.aborted) error(s, "open_app");
  }
  return {
    path: "/api/charm/v1/socket",
    async upgrade(req: Request, server: Bun.Server<CharmData>) {
      if (req.headers.has("origin") && !(await requestOriginAllowed(db, origins, req.headers)))
        return new Response(null, { status: 403 });
      const address = server.requestIP(req)?.address ?? "local";
      if (
        pending.size >= 128 ||
        live.size >= 1024 ||
        !(await adapters.rateLimiter.consume(`charm-open:${address}`, { limit: 60, windowMs: 60000 })).allowed
      )
        return new Response(null, { status: 429 });
      const data: CharmData = {
        kind: "charm",
        id: crypto.randomUUID(),
        code: "",
        expires: 0,
        allowed: new Set(),
        interval: 0,
        frames: 0,
      };
      return server.upgrade(req, { data }) ? undefined : new Response(null, { status: 400 });
    },
    open(s: Socket) {
      let code = newCode();
      while (pending.has(code)) code = newCode();
      s.data.code = code;
      pending.set(code, s);
      expire(s, 180_000);
      send(s, { type: "pair", code, seconds: 180 });
    },
    close,
    claim,
    member,
    list(userId: string, orgId: string) {
      return Array.from(live.values())
        .filter((s) => s.data.owner?.userId === userId && s.data.owner.orgId === orgId)
        .map((s) => ({ id: s.data.id, name: s.data.owner?.name ?? "", expires: s.data.expires }));
    },
    action(userId: string, orgId: string, id: string, cmd: "ring" | "remove") {
      const s = live.get(id);
      if (s?.data.owner?.userId !== userId || s.data.owner.orgId !== orgId) return false;
      if (cmd === "ring") send(s, { type: "ring" });
      else end(s, "removed");
      return true;
    },
    async message(s: Socket, raw: string | Buffer) {
      const d = s.data;
      const owner = d.owner;
      if (!owner || Date.now() >= d.expires) return end(s, "unpaired");
      if (Date.now() - d.interval >= 1000) {
        d.interval = Date.now();
        d.frames = 0;
      }
      if (++d.frames > 400) return end(s, "rate");
      if (typeof raw !== "string") {
        const a = d.take;
        if (
          !a ||
          raw.length === 0 ||
          raw.length > 8192 ||
          a.packets.length >= 1500 ||
          Date.now() - a.at > 35_000 ||
          (a.codec === "opus" ? !validPacket(raw) : raw.length % 2 || a.bytes + raw.length > 1_440_000)
        )
          return end(s, "format");
        a.packets.push(Buffer.from(raw));
        a.bytes += raw.length;
        return;
      }
      if (raw.length > 256) return end(s, "format");
      let frame: z.infer<typeof format>;
      try {
        frame = format.parse(JSON.parse(raw));
      } catch {
        return end(s, "format");
      }
      if (frame.type === "cancel") {
        d.take = undefined;
        d.work?.abort();
        d.work = undefined;
        send(s, { type: "cancelled" });
        return;
      }
      if (d.work) return end(s, "busy");
      if (frame.type === "begin") {
        if (d.take || !d.allowed.has(frame.agent)) return end(s, "agent");
        d.take = { agent: frame.agent, codec: frame.codec, packets: [], bytes: 0, at: Date.now() };
        return;
      }
      if (!d.take) return end(s, "no_recording");
      const work = new AbortController();
      const take = d.take;
      d.take = undefined;
      d.work = work;
      try {
        await turn(s, owner, take, work.signal);
      } catch (e) {
        if (!work.signal.aborted) error(s, e instanceof ValidationError ? e.code : "open_app");
      } finally {
        if (d.work === work) d.work = undefined;
      }
    },
  };
}
export type CharmSockets = ReturnType<typeof createCharms>;
