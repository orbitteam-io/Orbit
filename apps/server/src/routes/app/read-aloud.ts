import { createReadAloudVoice, ReadAloudError, type ReadAloudVoice } from "@cyryx-orbit/adapters";
import { availableSpeakers, baseLanguage } from "@cyryx-orbit/adapters";
import { and, eq, schema } from "@cyryx-orbit/db";
import { readAloud, requireAgentManager } from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, createAppRouter, errors, OrgParams, requireSession, security } from "./context";

const tags = ["Chat"];

/** The languages the apps come in. */
const APP_LANGUAGES = ["en", "pt-BR", "es", "fr", "de", "it", "nl", "pl", "ru", "tr", "id", "ja", "ko", "zh-Hans"];

/** Listens a minute per person: each one is a call to the voice server. */
const LISTENS = { limit: 20, windowMs: 60_000 };

/** The server's voice (ADR 0273): a test's, else the one `READ_ALOUD_URL` names, else none. */
export function readAloudVoiceOf(deps: Pick<AppDeps, "config" | "extras">): ReadAloudVoice | null {
  if (deps.extras?.readAloud !== undefined) return deps.extras.readAloud;
  const { READ_ALOUD_URL, READ_ALOUD_API_KEY, READ_ALOUD_MODEL } = deps.config;
  return READ_ALOUD_URL
    ? createReadAloudVoice({ baseUrl: READ_ALOUD_URL, apiKey: READ_ALOUD_API_KEY, model: READ_ALOUD_MODEL })
    : null;
}

/** The app languages a voice speaks, for the apps to offer Listen in (`auth-config`'s `readAloud`). */
export const readAloudLanguages = (voice: ReadAloudVoice | null) =>
  voice ? APP_LANGUAGES.filter((code) => voice.speaks(code)) : [];

/** An agent's reply read aloud (ADR 0273): Listen on a message, for who can read its conversation. */
export function readAloudRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const voice = readAloudVoiceOf(deps);
  const route = "/organizations/:orgId/agents/:agentId/voice-settings";
  const table = schema.orbiVoices;
  const samples: Record<string, string> = {
    en: "Hello, I'm ready to help you.",
    pt: "Olá, estou aqui para ajudar.",
    es: "Hola, estoy aquí para ayudarte.",
    fr: "Bonjour, je suis là pour vous aider.",
    it: "Ciao, sono qui per aiutarti.",
    ja: "こんにちは。お手伝いします。",
    zh: "你好，我来帮你。",
    de: "Hallo, ich bin bereit.",
    nl: "Hallo, ik help je graag.",
    pl: "Dzień dobry, chętnie pomogę.",
    ru: "Здравствуйте, я готов помочь.",
    tr: "Merhaba, yardım etmeye hazırım.",
    id: "Halo, saya siap membantu.",
    ko: "안녕하세요. 도와드릴게요.",
  };
  app.get(route, async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireAgentManager(deps.db, c.get("user").id, orgId, agentId);
    if (!voice) return c.json([]);
    const saved = await deps.db
      .select()
      .from(table)
      .where(and(eq(table.orgId, orgId), eq(table.agentId, agentId)));
    return c.json(
      readAloudLanguages(voice).map((language) => {
        const options = availableSpeakers(voice.model, language);
        const choice = saved.find((r) => r.language === baseLanguage(language))?.speaker;
        return { language, options, selected: choice && options.includes(choice) ? choice : options[0] };
      }),
    );
  });
  app.put(route, async (c) => {
    const { orgId, agentId } = c.req.param();
    await requireAgentManager(deps.db, c.get("user").id, orgId, agentId);
    const result = z
      .object({ language: z.string(), speaker: z.string() })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!voice || !result.success) return c.body(null, 400);
    const { language, speaker } = result.data;
    if (!readAloudLanguages(voice).includes(language) || !availableSpeakers(voice.model, language).includes(speaker))
      return c.body(null, 400);
    await deps.db
      .insert(table)
      .values({ orgId, agentId, language: baseLanguage(language), speaker })
      .onConflictDoUpdate({ target: [table.agentId, table.language], set: { speaker } });
    return c.json({ speaker });
  });
  app.get(`${route}/sample` as const, async (c) => {
    const { orgId, agentId } = c.req.param();
    const actor = c.get("user").id;
    await requireAgentManager(deps.db, actor, orgId, agentId);
    const { language = "", speaker = "" } = c.req.query();
    const text = samples[baseLanguage(language)];
    if (
      !voice ||
      !text ||
      !readAloudLanguages(voice).includes(language) ||
      !availableSpeakers(voice.model, language).includes(speaker)
    )
      return c.body(null, 400);
    if (!(await deps.adapters.rateLimiter.consume("read-aloud:" + actor, LISTENS)).allowed) return c.body(null, 429);
    try {
      return new Response(await voice.speak({ text, language, speaker }), {
        headers: { "content-type": "audio/mpeg", "cache-control": "private, no-store" },
      });
    } catch {
      return c.body(null, 502);
    }
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/messages/{messageId}/audio",
      tags,
      security,
      summary: "An agent's message read aloud, as MP3",
      description:
        "Off (404 `read_aloud.off`) without `READ_ALOUD_URL`. Only an agent's message (400 `read_aloud.not_agent`), in the voice for `language` (400 `read_aloud.language` when the server has none for it). Nothing is kept: each call asks the voice server again.",
      request: {
        params: OrgParams.extend({ messageId: z.uuid() }),
        query: z.object({
          language: z
            .string()
            .regex(/^[a-zA-Z]{2,3}([-_][a-zA-Z0-9]{2,8})?$/)
            .openapi({ description: "The language of the words, e.g. `pt-BR`, `en`." }),
        }),
      },
      responses: {
        200: { description: "The words as MP3", content: { "audio/mpeg": { schema: z.any() } } },
        429: errorResponse("Too many (`rate_limited`)"),
        502: errorResponse("The voice server failed (`read_aloud.failed`)"),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, messageId } = c.req.valid("param");
      const { language } = c.req.valid("query");
      const user = c.get("user");
      if (!voice) return apiError(c, 404, "read_aloud.off", "Reading aloud is off on this server");
      if (!(await deps.adapters.rateLimiter.consume(`read-aloud:${user.id}`, LISTENS)).allowed) {
        return apiError(c, 429, "rate_limited", "Slow down");
      }
      try {
        const audio = await readAloud({ db: deps.db, voice }, user.id, orgId, messageId, language);
        return new Response(audio, {
          status: 200,
          headers: {
            "content-type": "audio/mpeg",
            "cache-control": "private, no-store",
            "x-content-type-options": "nosniff",
          },
        });
      } catch (error) {
        if (error instanceof ReadAloudError) {
          deps.log?.warn("read aloud failed", { status: error.status });
          return apiError(c, 502, "read_aloud.failed", "The voice didn't answer. Try again.");
        }
        throw error;
      }
    },
  );

  return app;
}
