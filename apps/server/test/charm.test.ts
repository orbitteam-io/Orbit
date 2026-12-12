import { afterEach, expect, test } from "bun:test";
import { createReadAloudVoice } from "@cyryx-orbit/adapters";
import { eq, schema } from "@cyryx-orbit/db";
import { oggOpus, validPacket, wave24 } from "../src/realtime/charm-audio";
import { browser, createTestServer, listen, seedOrg, signUp, type TestServer, upgradeStatus } from "./harness";

let t: TestServer | undefined;
let stop: (() => void) | undefined;
afterEach(async () => {
  stop?.();
  await t?.close();
  stop = undefined;
  t = undefined;
});

test("recordings have bounded, consistent 24kHz WAV and Ogg Opus containers", () => {
  const wave = wave24(Buffer.alloc(48000));
  expect(wave.readUInt32LE(24)).toBe(24000);
  expect(wave.readUInt32LE(40)).toBe(48000);
  const packet = Buffer.from([0xf8, 0xff, 0xfe]);
  expect(validPacket(packet)).toBe(true);
  expect(validPacket(Buffer.from([0]))).toBe(false);
  expect(validPacket(Buffer.alloc(1280))).toBe(false);
  const bytes = oggOpus(Array(50).fill(packet), 77);
  expect(bytes.toString("ascii", 0, 4)).toBe("OggS");
  expect(bytes.includes(Buffer.from("OpusHead"))).toBe(true);
  expect(bytes.readUInt32LE(bytes.indexOf("OpusHead") + 12)).toBe(16000);
  const last = bytes.lastIndexOf("OggS");
  expect(bytes.readBigUInt64LE(last + 6)).toBe(48000n);
  expect(bytes[last + 5]).toBe(4);
});
async function setup() {
  const readAloud = createReadAloudVoice({
    baseUrl: "https://local.invalid/v1",
    fetch: (async (_url, init) => {
      const json = JSON.parse(String(init?.body));
      if (json.response_format !== "pcm" || !json.stream || json.voice !== "pf_dora")
        return new Response(null, { status: 400 });
      return new Response(new Uint8Array(3840), { headers: { "content-type": "audio/pcm" } });
    }) as typeof fetch,
  });
  const server = await createTestServer({
    env: { ALLOW_SIGNUP: "true", GROQ_API_KEY: "groq-testing-1234" },
    speechFetch: (async () => Response.json({ text: "Como vai a entrega?" })) as unknown as typeof fetch,
    readAloud,
  });
  t = server;
  const owner = browser(server);
  await signUp(owner, "owner@example.com");
  const { orgId, agentId } = await seedOrg(owner);
  const app = listen(server);
  stop = () => app.stop(true);
  const url = `ws://127.0.0.1:${app.port}/api/charm/v1/socket`;
  const socket = new WebSocket(url);
  const frames: (string | ArrayBuffer)[] = [];
  socket.binaryType = "arraybuffer";
  socket.onmessage = (ev) => frames.push(ev.data);
  const receive = async () => {
    for (let i = 0; i < 500 && !frames.length; i++) await Bun.sleep(15);
    const frame = frames.shift();
    if (frame === undefined) throw new Error(`No response from socket, state ${socket.readyState}`);
    return typeof frame === "string" ? JSON.parse(frame) : frame;
  };
  const pair = await receive();
  expect(pair.type).toBe("pair");
  expect(pair.code).toMatch(/^[A-Z]{6}$/);
  const path = `/api/app/organizations/${orgId}/charms`;
  const link = { json: { code: pair.code, language: "pt-BR", name: "Mesa" } };
  const bind = async () => {
    const res = await owner(path, link);
    const out = (await res.json()) as { charms: { id: string }[] };
    expect(res.status, JSON.stringify(out)).toBe(200);
    let agent: { name: string } | undefined;
    let frame: { type: string; id: string; name: string };
    do {
      frame = await receive();
      if (frame.id === agentId) agent = frame;
    } while (frame.type === "agent");
    expect(agent?.name).toBe("Deimos");
    expect(frame.type).toBe("ready");
    expect(out.charms[0]?.id).toBe(frame.id);
    return frame.id as string;
  };
  const command = (type: string) => socket.send(JSON.stringify({ type }));
  const record = () => socket.send(JSON.stringify({ type: "begin", agent: agentId, codec: "pcm" }));
  return { server, owner, agentId, path, link, receive, bind, socket, command, record, url };
}

test("connected device, actual DM, transcription job, correlated agent response, streaming PCM and removal", async () => {
  const { server, owner, path, link, receive, bind, socket, command, record, url, agentId } = await setup();
  expect(await upgradeStatus(url, { origin: "https://outside.invalid" })).toBe(403);
  expect((await browser(server)(path, link)).status).toBe(401);
  expect((await owner(path, { ...link, origin: "https://outside.invalid" })).status).toBe(403);
  const other = browser(server);
  await signUp(other, "visitor@example.com");
  const denied = await other(path, link);
  expect([403, 404], await denied.text()).toContain(denied.status);
  const id = await bind();
  {
    const refused = await owner(path, link);
    expect(refused.status, await refused.text()).toBe(409);
  }
  expect((await other(`${path}/${id}`, { json: { action: "remove" } })).status).toBe(404);
  expect((await owner(`${path}/${id}`, { json: { action: "ring" } })).status).toBe(200);
  expect((await receive()).type).toBe("ring");
  record();
  socket.send(new Uint8Array(960));
  command("cancel");
  expect((await receive()).type).toBe("cancelled");
  expect(await server.db.select().from(schema.voiceClips)).toHaveLength(0);
  record();
  for (let i = 0; i < 10; i++) socket.send(new Uint8Array(4800));
  command("finish");
  const stored = await receive();
  expect(stored.type, JSON.stringify(stored)).toBe("stored");
  await server.drain();
  const [clip] = await server.db.select().from(schema.voiceClips).where(eq(schema.voiceClips.id, stored.clipId));
  expect(clip?.status).toBe("sent");
  const [run] = await server.db
    .select()
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.triggerMessageId, clip?.messageId ?? ""));
  expect(run?.channelId).toBe(clip?.channelId);
  expect(run?.agentId).toBe(agentId);
  const reply = await receive();
  expect(reply.type, JSON.stringify(reply)).toBe("reply");
  expect(reply.text.length).toBeGreaterThan(0);
  expect((await receive()).byteLength).toBe(1920);
  expect((await receive()).byteLength).toBe(1920);
  expect(await receive()).toEqual({ type: "done", sound: true });
  expect((await owner(`${path}/${id}`, { json: { action: "remove" } })).status).toBe(200);
  expect(await (await owner(path)).json()).toEqual({ charms: [] });
}, 60000);

test("a disabled microphone refuses pairing, an unknown agent closes the connection", async () => {
  const { owner, path, link, bind, socket, server } = await setup();
  const settings = path.replace(/charms$/, "settings");
  await owner(settings, { method: "PATCH", json: { voiceMessages: false } });
  {
    const refused = await owner(path, link);
    expect(refused.status, await refused.text()).toBe(409);
  }
  await owner(settings, { method: "PATCH", json: { voiceMessages: true } });
  await bind();
  const closed = new Promise<number>((resolve) => {
    socket.onclose = (e) => resolve(e.code);
  });
  socket.send(JSON.stringify({ type: "begin", agent: crypto.randomUUID(), codec: "opus" }));
  expect(await closed).toBe(1000);
  expect(await server.db.select().from(schema.voiceClips)).toHaveLength(0);
}, 45000);
