import {
  isOrbitCloud,
  isServerAppId,
  NotFoundError,
  oauthRedirectUri,
  pinnedOwner,
  SERVER_APP_IDS,
  type ServerApps,
  ValidationError,
} from "@cyryx-orbit/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { apiError, errorResponse } from "../../http/errors";
import { type AppDeps, body, createAppRouter, errors, json, requireSession, security } from "./context";

const tags = ["System"];

const AppView = z
  .object({
    id: z.enum(SERVER_APP_IDS).openapi({ description: "The connector whose sign-in the app is for." }),
    source: z.enum(["env", "settings"]).nullable().openapi({
      description: "`env`: the server's `CONNECTOR_*` variables, read-only here. `settings`: saved here. Null: none.",
    }),
    hint: z.string().nullable().openapi({ description: "The client id's last 4 characters. No secret is returned." }),
  })
  .openapi("ServerApp");

const View = z
  .object({
    redirectUri: z.string().openapi({ description: "The one redirect URI to register in every app." }),
    readable: z.boolean().openapi({
      description: "False when the saved apps don't open on this server (another `ORBIT_SECRET`): save them again.",
    }),
    apps: z.array(AppView),
  })
  .openapi("ServerApps");

const text = (max: number) => z.string().trim().min(1).max(max);
const App = z.object({
  clientId: text(500).openapi({
    description: "The app's client id (X, GitHub…), client key (TikTok), app id (Meta) or Composio's project API key.",
  }),
  clientSecret: z.string().trim().max(500).openapi({
    description:
      "Its secret. Sealed, never returned. Empty only for Composio, whose project key is `clientId` and this its optional webhook secret (ADR 0271 addendum).",
  }),
  configId: text(500).optional().openapi({ description: "Meta Ads only: the Login for Business configuration id." }),
});
const Id = z.object({ id: z.string().openapi({ param: { name: "id", in: "path" } }) });

/** Limits writes, so a session can't churn the audit log of every workspace. */
const WRITES = { limit: 20, windowMs: 60_000 };

const notFound = "404 for everyone but the installation's pinned owner (ADR 0073), and on Orbit itself.";

/**
 * The server's own apps at the services people sign in to (ADR 0271): only the installation's pinned owner, and never
 * on Orbit's own servers, whose apps are in their environment. A save turns the connector on in every workspace at
 * once; a removal stops new sign-ins and leaves the accounts already connected to fail at their next refresh.
 */
export function serverAppRoutes(deps: AppDeps) {
  const { db, config } = deps;
  const app = createAppRouter(deps);
  app.use("/server-apps", requireSession(deps.auth));
  app.use("/server-apps/*", requireSession(deps.auth));

  const ownerOnly = async (userId: string): Promise<ServerApps> => {
    const store = deps.extras?.serverApps;
    if (!store || isOrbitCloud(config.PUBLIC_URL) || (await pinnedOwner(db)) !== userId) throw new NotFoundError();
    return store;
  };
  const allowed = async (userId: string) =>
    (await deps.adapters.rateLimiter.consume(`server-apps:${userId}`, WRITES)).allowed;
  const redirectUri = oauthRedirectUri(config.PUBLIC_URL);
  const idOf = (raw: string) => {
    if (!isServerAppId(raw)) throw new NotFoundError();
    return raw;
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/server-apps",
      tags,
      summary: "This server's apps for connectors' sign-ins: where each comes from and its client id's last 4",
      description: notFound,
      security,
      responses: { 200: json(View), 401: errors[401], 404: errors[404] },
    }),
    async (c) => {
      const store = await ownerOnly(c.get("user").id);
      return c.json({ redirectUri, ...(await store.view()) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/server-apps/{id}",
      tags,
      summary: "Save this server's app for one connector",
      description: `${notFound} 409 \`connector_app_env\` while the connector's \`CONNECTOR_*\` variables are set. The connector is offered in every workspace at once. Recorded in every workspace's audit log, with the connector's id only.`,
      security,
      request: { params: Id, body: body(App) },
      responses: {
        200: json(View),
        ...errors,
        422: errorResponse("Not a client id and a secret (`connector_app_invalid`)"),
        429: errorResponse("Too many tries (`rate_limited`)"),
      },
    }),
    async (c) => {
      const user = c.get("user");
      const store = await ownerOnly(user.id);
      const id = idOf(c.req.valid("param").id);
      if (!(await allowed(user.id))) return apiError(c, 429, "rate_limited", "Too many tries. Wait a minute.");
      try {
        const apps = await store.save(id, c.req.valid("json"), user.id);
        return c.json({ redirectUri, readable: true, apps }, 200);
      } catch (error) {
        if (error instanceof ValidationError && error.code === "connector_app_invalid") {
          return apiError(c, 422, error.code, error.message);
        }
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/server-apps/{id}",
      tags,
      summary: "Remove this server's app for one connector",
      description: `${notFound} 409 \`connector_app_env\` while its variables are set. New sign-ins stop in every workspace at once. Recorded in every workspace's audit log.`,
      security,
      request: { params: Id },
      responses: { 200: json(View), 401: errors[401], 404: errors[404], 409: errors[409] },
    }),
    async (c) => {
      const user = c.get("user");
      const store = await ownerOnly(user.id);
      const apps = await store.remove(idOf(c.req.valid("param").id), user.id);
      return c.json({ redirectUri, readable: true, apps }, 200);
    },
  );

  return app;
}
