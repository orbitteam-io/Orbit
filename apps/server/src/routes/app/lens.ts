import { askLens, deriveSecret, lensOptions, lookupLens } from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { apiError, errorResponse } from "../../http/errors";
import {
  type AppDeps,
  type AppEnv,
  body,
  createAppRouter,
  errors,
  json,
  OrgParams,
  requireSession,
  security,
} from "./context";

import { callAudioRoutes } from "./lens-audio";
import { CallInput, CallResult, lensCalls, recordLiveTurn } from "./lens-calls";
import { canDelegate, lensWork, Work, WorkResult } from "./lens-work";

import { pilotWorkspace } from "./master-flags";

const path = "/organizations/{orgId}/lens";
const tags = ["Lens"];
const Source = z.enum(["wiki", "message", "event"]);
const Reference = z.strictObject({
  source: Source,
  id: z.uuid(),
  occurrence: z.string().max(40),
  offset: z.number().int().min(0).max(8000000),
  until: z.number().int().positive(),
  proof: z.string().regex(/^[a-f0-9]{64}$/),
});
const Lookup = z.strictObject({
  mode: z.literal("lookup"),
  target: z.string().regex(/^[a-f0-9]{64}$/),
  source: Source,
  query: z.string().trim().min(2).max(120),
});
const Results = z.object({
  results: z.array(z.object({ title: z.string(), excerpt: z.string(), version: z.string(), ref: Reference })),
});
const Answer = z.object({ answer: z.string(), model: z.string(), costNanoUsd: z.number() });
const Input = z.strictObject({
  target: z.string().regex(/^[a-f0-9]{64}$/),
  question: z.string().trim().min(1).max(2000),
  history: z.array(z.strictObject({ question: z.string().max(2000), answer: z.string().max(8000) })).max(3),
  items: z
    .array(
      z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("record"), ref: Reference }),
        z.strictObject({ kind: z.literal("text"), data: z.string().min(1).max(8000) }),
        z.strictObject({ kind: z.literal("crop"), data: z.string().min(1).max(4_000_000) }),
      ]),
    )
    .min(1)
    .max(6),
});

const Live = z
  .strictObject({
    target: Input.shape.target,
    question: z.string().trim().min(1).max(4000),
    history: z.array(z.strictObject({ question: z.string().max(4000), answer: z.string().max(8000) })).max(3),
    participants: z.array(z.string().trim().min(1).max(120)).min(1).max(8),
    language: z.enum(["en", "pt"]),
    allowApi: z.boolean(),
    callId: z.uuid().optional(),
    turnId: z.uuid().optional(),
  })
  .refine((input) => !!input.callId === !!input.turnId, "Supply both call and turn IDs.");

const ComputerStep = z.strictObject({
  mode: z.literal("computer"),
  target: z.string().regex(/^[a-f0-9]{64}$/),
  question: z.string().trim().min(1).max(1600),
  data: z.string().min(1).max(4_000_000),
  advancedClicks: z.literal(true).optional(),
  previous: z
    .array(z.enum(["click", "double_click", "right_click", "move", "type", "scroll", "drag", "key", "wait"]))
    .max(11),
});

export function lensRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  const hub = deps.extras?.sandbox?.machines?.hub;
  const allowedProviders = deps.config.ORBIT_MODEL_PROVIDERS;
  const base = "/organizations/:orgId/lens";
  const audio = [base + "/audio", base + "/calls/:callId/transcribe", base + "/calls/:callId/speak"];
  for (const endpoint of [base + "/live", base + "/calls", ...audio])
    app.use(endpoint, async (c, next) =>
      pilotWorkspace(deps.config, c.req.param("orgId") ?? "") ? next() : c.notFound(),
    );
  for (const endpoint of [base, base + "/live", base + "/calls", ...audio]) {
    app.use(endpoint, requireSession(deps.auth));
    app.use(endpoint, async (c, next) => {
      if (deps.config.ORBIT_LOCAL_PROFILE === "private")
        return apiError(c, 403, "lens.private", "External models are disabled in private mode.");
      await next();
    });
  }
  app.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      security,
      summary: "Review the workspace and model before asking Lens",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            org: z.string(),
            account: z.string(),
            links: z.array(z.string()),
            work: z.boolean(),
            computerPlanOnly: z.literal(true),
            advancedClicks: z.literal(true),
            agents: z.array(
              z.object({
                target: z.string(),
                agentId: z.string(),
                color: z.string(),
                name: z.string(),
                model: z.string(),
                provider: z.string(),
                billing: z.enum(["plan", "api"]),
                canDelegate: z.boolean(),
              }),
            ),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const user = c.get("user");
      c.header("Cache-Control", "no-store");
      return c.json(
        {
          ...(await lensOptions(deps.db, user.id, c.req.valid("param").orgId, allowedProviders, hub)),
          account: user.email,
          computerPlanOnly: true as const,
          advancedClicks: true as const,
          work: canDelegate(deps, c.req.valid("param").orgId),
        },
        200,
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path,
      tags,
      security,
      summary: "Review selections, look up evidence or explicitly delegate a reviewed task",
      request: { params: OrgParams, body: body(z.union([Lookup, Input, Work, ComputerStep])) },
      responses: {
        200: {
          description:
            "Search previews or a Lens answer. Request text/event-stream for progressive text, followed by one final result or a failure.",
          content: {
            "application/json": { schema: z.union([Results, Answer, WorkResult]) },
            "text/event-stream": { schema: z.string() },
          },
        },
        429: errorResponse("Too many reviews"),
        ...errors,
      },
    }),
    async (c) => {
      const userId = c.get("user").id;
      const { orgId } = c.req.valid("param");
      const input = c.req.valid("json");
      const tracking = "mode" in input && input.mode === "progress";
      const bucket = tracking ? "lens-progress:" : "mode" in input && input.mode === "stop" ? "lens-stop:" : "lens:";
      if (
        !(await deps.adapters.rateLimiter.consume(bucket + userId, { limit: tracking ? 60 : 30, windowMs: 60_000 }))
          .allowed
      )
        return apiError(c, 429, "rate_limited", "Too many reviews.");
      c.header("Cache-Control", "no-store");
      const evidenceKey = deriveSecret(deps.config.ORBIT_SECRET, "lens-evidence");
      if ("mode" in input && input.mode === "computer") {
        if (!canDelegate(deps, orgId))
          return apiError(c, 403, "computer.disabled", "Computer use is disabled for this workspace.");
        c.header("Cache-Control", "private, no-store");
        return c.json(
          await askLens(
            deps.db,
            undefined,
            userId,
            orgId,
            {
              target: input.target,
              question: input.question,
              items: [{ kind: "crop", data: input.data }],
              history: input.previous.map((op) => ({ question: "Previous action", answer: op })),
            },
            c.req.raw.signal,
            { hub, allowedProviders, computer: true, advancedClicks: input.advancedClicks === true },
          ),
          200,
        );
      }
      if ("mode" in input && input.mode !== "lookup") return c.json(await lensWork(deps, userId, orgId, input), 200);
      if ("mode" in input)
        return c.json(await lookupLens(deps.db, userId, orgId, input, evidenceKey, allowedProviders, hub), 200);
      return answer(c, (signal, onDelta) =>
        askLens(deps.db, deps.extras?.context?.gateway, userId, orgId, input, signal, {
          evidenceKey,
          allowedProviders,
          hub,
          onDelta,
        }),
      );
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/lens/calls",
      tags,
      security,
      summary: "Manage the caller's private spoken conversation records",
      request: { params: OrgParams, body: body(CallInput) },
      responses: { 200: json(CallResult), 429: errorResponse("Too many call requests"), ...errors },
    }),
    async (c) => {
      const user = c.get("user").id;
      const input = c.req.valid("json");
      if (!(await deps.adapters.rateLimiter.consume("lens-calls:" + user, { limit: 60, windowMs: 60_000 })).allowed)
        return apiError(c, 429, "rate_limited", "Too many call requests.");
      c.header("Cache-Control", "private, no-store");
      return c.json(await lensCalls(deps, c.req.valid("param").orgId, user, input), 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/lens/live",
      tags,
      security,
      summary: "Ask one selected Orbi for a text-only live call reply",
      request: { params: OrgParams, body: body(Live) },
      responses: {
        200: {
          description: "A spoken reply as text. Event streams finish with one result or interruption.",
          content: {
            "application/json": { schema: Answer },
            "text/event-stream": { schema: z.string() },
          },
        },
        429: errorResponse("Too many reviews"),
        ...errors,
      },
    }),
    async (c) => {
      const userId = c.get("user").id;
      const { orgId } = c.req.valid("param");
      const input = c.req.valid("json");
      if (!(await deps.adapters.rateLimiter.consume("lens:" + userId, { limit: 30, windowMs: 60_000 })).allowed)
        return apiError(c, 429, "rate_limited", "Too many reviews.");
      c.header("Cache-Control", "no-store");
      return answer(c, (signal, onDelta) =>
        recordLiveTurn(deps.db, orgId, userId, input, (claimLiveTurn) =>
          askLens(deps.db, deps.extras?.context?.gateway, userId, orgId, input, signal, {
            allowedProviders,
            hub,
            onDelta,
            claimLiveTurn,
          }),
        ),
      );
    },
  );
  callAudioRoutes(app, deps);
  return app;
}

async function answer(
  c: Context<AppEnv>,
  run: (signal: AbortSignal, onDelta?: (text: string) => void) => ReturnType<typeof askLens>,
) {
  if (c.req.header("accept") !== "text/event-stream") return c.json(await run(c.req.raw.signal), 200);
  const controller = new AbortController();
  const signal = AbortSignal.any([c.req.raw.signal, controller.signal]);
  const encoder = new TextEncoder();
  let output: ReadableStreamDefaultController<Uint8Array>;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(writer) {
      output = writer;
    },
    cancel() {
      cancelled = true;
      controller.abort();
    },
  });
  let sent = 0;
  const send = (frame: unknown) => {
    if (!cancelled) output.enqueue(encoder.encode("data: " + JSON.stringify(frame) + "\n\n"));
  };
  // Delay headers until the first answer token or final result. Permission and validation errors
  // still get their ordinary HTTP status. After the first token, an error only discards the draft.
  let begin!: () => void;
  const ready = new Promise<void>((resolve) => {
    begin = resolve;
  });
  const dispatch = run(signal, (text) => {
    const delta = text.slice(0, 8000 - sent);
    if (!delta) return;
    sent += delta.length;
    send({ delta });
    begin();
  })
    .then(
      (result) => {
        send({ result });
      },
      (error: unknown) => {
        if (!sent) throw error;
        send({ error: "interrupted" });
      },
    )
    .finally(() => {
      if (!cancelled) output.close();
    });
  await Promise.race([ready, dispatch]);
  c.header("Content-Type", "text/event-stream; charset=utf-8");
  c.header("Cache-Control", "private, no-store, no-transform");
  c.header("X-Accel-Buffering", "no");
  return c.body(stream, 200);
}
