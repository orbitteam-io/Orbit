/** Temporary loopback bench. No production sign-in, transcription, inference or external speech service. */

import { schema } from "@cyryx-orbit/db";
import { STANDARD_CREW } from "@cyryx-orbit/tokens/crew";
import type { SocketData } from "../../apps/server/src/realtime/ws";
import { browser, createTestServer, seedOrg, signUp } from "../../apps/server/test/harness";

if (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL) throw new Error("Run the bench with no database URL");
let pcm = new Uint8Array();
let count = 0;
const server = await createTestServer({
  env: { ALLOW_SIGNUP: "true", GROQ_API_KEY: "local-test-only" },
  reply: () => ({ chunks: ["Teste USB. Ouça sua gravação. Nenhum agente real conectado."] }),
  speechFetch: (async (_url: unknown, init?: RequestInit) => {
    const file = init?.body instanceof FormData ? init.body.get("file") : null;
    if (!(file instanceof Blob)) throw new Error("No recording");
    const proc = Bun.spawn(
      [
        "ffmpeg",
        "-v",
        "error",
        "-protocol_whitelist",
        "pipe",
        "-i",
        "pipe:0",
        "-t",
        "30",
        "-ac",
        "1",
        "-ar",
        "24000",
        "-f",
        "s16le",
        "pipe:1",
      ],
      { stdin: file, stdout: "pipe", stderr: "ignore" },
    );
    const sound = await new Response(proc.stdout).arrayBuffer();
    if ((await proc.exited) !== 0 || !sound.byteLength) throw new Error("Audio decode failed");
    pcm = new Uint8Array(sound);
    const samples = new Int16Array(sound);
    let peak = 0;
    for (const v of samples) peak = Math.max(peak, Math.abs(v));
    console.log("Local recording", ++count, "duration", Math.round(samples.length / 24), "ms, peak", peak);
    return Response.json({ text: "Teste de áudio USB" });
  }) as typeof fetch,
  readAloud: {
    model: "bench",
    speaks: () => true,
    speak: async () => new Uint8Array(),
    async streamPcm() {
      const stream = new Response(pcm).body;
      if (!stream) throw new Error("No PCM data");
      return stream;
    },
  },
});
const local = browser(server);
await signUp(local, "bench@example.com");
const { orgId, agentId, credentialId } = await seedOrg(local);
const roster = `/api/app/organizations/${orgId}/agents`;
// Only the loopback test workspace. Reuse the published crew and its exact appearance settings.
for (const [i, member] of STANDARD_CREW.entries()) {
  const appearance = member.look;
  const identity = { name: member.name, handle: member.key, appearance };
  const res =
    i === 0
      ? await local(`${roster}/${agentId}`, { method: "PATCH", json: identity })
      : await local(roster, { json: { ...identity, credentialId, model: "claude-sonnet-5-5", monthlyBudgetUsd: 50 } });
  if (!res.ok) throw new Error(`Failed to seed the local crew: ${res.status} ${member.key}`);
}
const endpoint = `/api/app/organizations/${orgId}/charms`;
const socketPath = "/api/charm/v1/socket";
const app = Bun.serve<SocketData>({
  hostname: "127.0.0.1",
  port: 37383,
  fetch: (req, srv) => {
    if (new URL(req.url).pathname !== socketPath || req.headers.has("origin"))
      return new Response(null, { status: 403 });
    return server.realtime.fetch(req, srv, () => new Response(null, { status: 404 }));
  },
  websocket: server.realtime.websocket,
});
console.log(`LOCAL ECHO ONLY. Connect via ws://127.0.0.1:${app.port}${socketPath}`);
console.log("Enter the six letters shown on the Charm. Type ring to locate or exit to quit.");
let running = false;
const tick = setInterval(async () => {
  if (running) return;
  running = true;
  try {
    await server.drain();
  } finally {
    running = false;
  }
}, 450);
for await (const raw of console) {
  const code = raw.trim().toUpperCase();
  if (code === "EXIT") break;
  if (code === "RING") {
    const { charms } = (await (await local(endpoint)).json()) as { charms: { id: string }[] };
    for (const d of charms) await local(`${endpoint}/${d.id}`, { json: { action: "ring" } });
    console.log("Rang", charms.length);
    continue;
  }
  if (!/^[A-HJ-NP-Z]{6}$/.test(code)) continue;
  const res = await local(endpoint, { json: { code, name: "USB bench", language: "pt-BR" } });
  console.log(res.ok ? "Paired for local echo. Hold to speak." : `Pairing error ${res.status}`);
}
clearInterval(tick);
app.stop(true);
while (running) await Bun.sleep(50);
const records = await server.db.select({ id: schema.voiceClips.id }).from(schema.voiceClips);
console.log("Test recordings in ephemeral DB", records.length);
await server.close();
