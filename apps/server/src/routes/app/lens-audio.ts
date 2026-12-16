import { audioExtensionOf, createSpeechEngine, READ_ALOUD_MAX_CHARS } from "@cyryx-orbit/adapters";
import { can, getMembership, NotFoundError } from "@cyryx-orbit/engine";
import { z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { apiError } from "../../http/errors";
import type { AppDeps, createAppRouter } from "./context";
import { requireLiveCaller } from "./lens-calls";
import { readAloudVoiceOf } from "./read-aloud";

const language = z.enum(["en", "pt"]);
const spoken = z.strictObject({
  voiceSlot: z.number().int().min(0).max(7).optional(),
  language,
  text: z.string().trim().min(1).max(READ_ALOUD_MAX_CHARS),
});
const maxBytes = 2 * 1024 * 1024;
const rate = { limit: 30, windowMs: 60_000 };

// The general voice-message pipeline may fall back to billed services.
// Call audio may go only to Orbit's own speech services and is never saved.
function internal(url: string | undefined, service: string) {
  if (!url) return false;
  const { hostname, protocol } = new URL(url);
  return ["http:", "https:"].includes(protocol) && [service, "127.0.0.1", "localhost", "[::1]"].includes(hostname);
}
export function callAudioRoutes(app: ReturnType<typeof createAppRouter>, deps: AppDeps) {
  const { config, db } = deps;
  const stt = internal(config.LOCAL_SPEECH_URL, "speech")
    ? createSpeechEngine(
        "local",
        {
          baseUrl: config.LOCAL_SPEECH_URL,
          model: config.LOCAL_SPEECH_MODEL,
          apiKey: config.LOCAL_SPEECH_API_KEY,
        },
        { fetch: deps.extras?.callSpeechFetch, timeoutMs: 30000 },
      )
    : null;
  const voice = internal(config.READ_ALOUD_URL, "read-aloud") ? readAloudVoiceOf(deps) : null;
  const root = "/organizations/:orgId/lens";
  const call = root + "/calls/:callId";
  app.get(root + "/audio", async (c) => {
    const orgId = c.req.param("orgId");
    if (!orgId || !z.uuid().safeParse(orgId).success) throw new NotFoundError();
    const membership = await getMembership(db, c.get("user").id, orgId);
    if (!membership || !can(membership, "talk_to_agents")) throw new NotFoundError();
    c.header("Cache-Control", "private, no-store");
    return c.json({ transcribe: !!stt, speak: language.options.filter((lang) => voice?.speaks(lang)) });
  });
  for (const endpoint of ["transcribe", "speak"]) {
    const path = call + "/" + endpoint;
    app.use(
      path,
      bodyLimit({
        maxSize: endpoint === "transcribe" ? maxBytes : 32768,
        onError: (c) => apiError(c, 413, "call.large", "Audio turn too large."),
      }),
    );
    app.use(path, async (c, next) => {
      const user = c.get("user").id;
      const orgId = c.req.param("orgId");
      const callId = c.req.param("callId");
      if (!orgId || !callId || !z.uuid().safeParse(orgId).success || !z.uuid().safeParse(callId).success)
        throw new NotFoundError();
      if (!(await deps.adapters.rateLimiter.consume("call-" + endpoint + ":" + user, rate)).allowed)
        return apiError(c, 429, "rate_limited", "Slow down.");
      await requireLiveCaller(db, orgId, user, callId);
      c.header("Cache-Control", "private, no-store");
      await next();
    });
  }
  app.post(call + "/transcribe", async (c) => {
    if (!stt) throw new NotFoundError();
    const lang = language.safeParse(c.req.query("lang"));
    const contentType = c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!lang.success || !["webm", "m4a", "ogg", "wav"].includes(audioExtensionOf(contentType) ?? ""))
      return apiError(c, 400, "call.format", "Unsupported speech format.");
    const audio = new Uint8Array(await c.req.arrayBuffer());
    if (!audio.length || audio.length > maxBytes) return apiError(c, 400, "call.audio", "Invalid recording.");
    try {
      const { text } = await stt.file({
        audio,
        contentType,
        language: lang.data,
        terms: [],
        orgId: c.req.param("orgId"),
      });
      return c.json({ text: text.trim() });
    } catch {
      return apiError(c, 502, "call.transcription", "Speech recognition unavailable.");
    }
  });
  app.post(call + "/speak", async (c) => {
    if (!voice) throw new NotFoundError();
    const input = spoken.safeParse(await c.req.json().catch(() => null));
    if (!input.success || !voice.speaks(input.data.language))
      return apiError(c, 400, "call.voice", "Invalid speech request.");
    try {
      if (c.req.header("accept") === "audio/pcm" && voice.streamPcm && voice.model.toLowerCase().startsWith("kokoro")) {
        const stream = await voice.streamPcm(input.data, c.req.raw.signal);
        return new Response(stream, {
          headers: {
            "content-type": "audio/pcm",
            "cache-control": "private, no-store, no-transform",
            "x-accel-buffering": "no",
            "x-content-type-options": "nosniff",
          },
        });
      }
      const audio = await voice.speak(input.data);
      return new Response(audio, {
        headers: {
          "content-type": "audio/mpeg",
          "cache-control": "private, no-store",
          "x-content-type-options": "nosniff",
        },
      });
    } catch {
      return apiError(c, 502, "call.voice", "Voice unavailable.");
    }
  });
}
