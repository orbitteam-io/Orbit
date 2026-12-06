import {
  decryptCredential,
  type GyroKey,
  type GyroKeyView,
  gyroMonth,
  isOrbitCloud,
  NotFoundError,
  pinnedOwner,
  requirePermission,
  ValidationError,
} from "@cyryx-orbit/engine";
import { nanoUsdToUsd } from "@cyryx-orbit/providers";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, body, createAppRouter, errors, json, requireSession, security } from "./context";

const tags = ["System"];

const Gyro = z
  .object({
    source: z
      .enum(["env", "settings"])
      .nullable()
      .openapi({ description: "`env`: `GYRO_API_KEY`, read-only here. `settings`: added here. Null: none." }),
    via: z.enum(["typesafe", "openrouter"]).nullable().openapi({
      description:
        "Who the key is from: Gyro is called and paid through TypeSafe, or through OpenRouter with an OpenRouter key. Null: no key, or a saved one this server can't open.",
    }),
    hint: z.string().nullable().openapi({ description: "The key's last 4 characters. The key is never returned." }),
    state: z.enum(["off", "ok", "invalid", "no_credit"]).openapi({
      description:
        "What its owner can fix: TypeSafe or OpenRouter refused the key, or its account is out of credit. Else `ok`.",
    }),
    month: z
      .object({ decisions: z.number().int(), costUsd: z.number() })
      .openapi({ description: "Gyro's calls this month (UTC), every workspace on the server together." }),
  })
  .openapi("GyroKey");

const ApiKey = z.union([
  z.object({
    apiKey: z.string().trim().min(8).max(512).openapi({
      description:
        "A TypeSafe key, or an OpenRouter key (`sk-or-…`), checked with a tiny Gyro call before it is stored. Printable ASCII with no spaces, else 422 `gyro_key_invalid` before any check, like a key that is refused.",
    }),
  }),
  z.object({
    orgId: z.uuid(),
    credentialId: z.uuid().openapi({
      description:
        "An OpenRouter key the workspace already has (Provider keys), copied as Gyro's key. Needs `manage_credentials` there; 404 for a key that isn't the workspace's, is revoked or isn't OpenRouter's.",
    }),
  }),
]);

/** Limits checking keys through this server, so it can't test keys in bulk. */
const WRITES = { limit: 10, windowMs: 60_000 };

const notFound = "404 for everyone but the installation's pinned owner (ADR 0073), and on Orbit itself.";
const tooMany = { 429: errorResponse("Too many tries (`rate_limited`)") };

/** The installation's Gyro key (ADR 0073): only its pinned owner, and never on Orbit's own servers. */
export function gyroRoutes(deps: AppDeps) {
  const { db, config } = deps;
  const app = createAppRouter(deps);
  app.use("/gyro", requireSession(deps.auth));
  app.use("/gyro/*", requireSession(deps.auth));

  const ownerOnly = async (userId: string): Promise<GyroKey> => {
    const gyro = deps.extras?.gyroKey;
    if (!gyro || isOrbitCloud(config.PUBLIC_URL) || (await pinnedOwner(db)) !== userId) throw new NotFoundError();
    return gyro;
  };
  const allowed = async (userId: string) => (await deps.adapters.rateLimiter.consume(`gyro:${userId}`, WRITES)).allowed;
  const withMonth = async (view: GyroKeyView) => {
    const month = await gyroMonth(db);
    return { ...view, month: { decisions: month.decisions, costUsd: nanoUsdToUsd(month.costNanoUsd) } };
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/gyro",
      tags,
      summary: "The installation's Gyro key: where it comes from, its last 4 characters and its state",
      description: notFound,
      security,
      responses: { 200: json(Gyro), 401: errors[401], 404: errors[404] },
    }),
    async (c) => {
      const gyro = await ownerOnly(c.get("user").id);
      return c.json(await withMonth(await gyro.view()), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/gyro",
      tags,
      summary: "Add or replace the Gyro key",
      description: `${notFound} A TypeSafe key, or an OpenRouter key (pasted, or the workspace's own) that calls the same Gyro through OpenRouter. Checked first: a refused key is not stored (422 \`gyro_key_invalid\`). 409 \`gyro_key_env\` while \`GYRO_API_KEY\` is set. Recorded in every workspace's audit log, with the key's last 4 characters.`,
      security,
      request: { body: body(ApiKey) },
      responses: {
        200: json(Gyro),
        ...errors,
        422: errorResponse("TypeSafe or OpenRouter refused the key, or it can't be one (`gyro_key_invalid`)"),
        ...tooMany,
      },
    }),
    async (c) => {
      const user = c.get("user");
      const gyro = await ownerOnly(user.id);
      if (!(await allowed(user.id))) return apiError(c, 429, "rate_limited", "Too many tries. Wait a minute.");
      const input = c.req.valid("json");
      let apiKey: string;
      let from: { orgId: string; credentialId: string } | undefined;
      if ("apiKey" in input) apiKey = input.apiKey;
      else {
        // The workspace's own OpenRouter key: its admins may already spend it, so its owner may hand it to Gyro.
        await requirePermission(db, user.id, input.orgId, "manage_credentials");
        const keyWrappers = [deps.adapters.keyWrapper, ...deps.adapters.legacyKeyWrappers];
        const credential = await decryptCredential(db, keyWrappers, input.orgId, input.credentialId);
        if (credential?.provider !== "openrouter" || credential.options?.endpoint) throw new NotFoundError();
        apiKey = credential.apiKey;
        from = { orgId: input.orgId, credentialId: input.credentialId };
      }
      try {
        return c.json(await withMonth(await gyro.save(apiKey, user.id, from)), 200);
      } catch (error) {
        if (error instanceof ValidationError && error.code === "gyro_key_invalid") {
          return apiError(c, 422, error.code, error.message);
        }
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/gyro/check",
      tags,
      summary: "Check the Gyro key again, with TypeSafe or OpenRouter",
      description: `${notFound} An answer that says nothing about the key (a limit, an outage) leaves its state as it was.`,
      security,
      responses: { 200: json(Gyro), 401: errors[401], 404: errors[404], ...tooMany },
    }),
    async (c) => {
      const user = c.get("user");
      const gyro = await ownerOnly(user.id);
      if (!(await allowed(user.id))) return apiError(c, 429, "rate_limited", "Too many tries. Wait a minute.");
      return c.json(await withMonth(await gyro.check()), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/gyro",
      tags,
      summary: "Remove the Gyro key",
      description: `${notFound} 409 \`gyro_key_env\` while \`GYRO_API_KEY\` is set. Recorded in every workspace's audit log.`,
      security,
      responses: { 200: json(Gyro), 401: errors[401], 404: errors[404], 409: errors[409] },
    }),
    async (c) => {
      const user = c.get("user");
      const gyro = await ownerOnly(user.id);
      return c.json(await withMonth(await gyro.remove(user.id)), 200);
    },
  );

  return app;
}
