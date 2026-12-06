import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@cyryx-orbit/db";
import { type Browser, browser, createTestServer, signUp, type TestServer } from "./harness";

/**
 * The server's own apps at the services people sign in to (ADR 0271): only the installation's owner saves one, never
 * on Orbit, and the connector follows it in every workspace at once, without a restart.
 */

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const SECRET = "x_secret_do_not_leak_91c4";
const X_APP = { clientId: "x-client-id-AbCd", clientSecret: SECRET };

async function start(env: Record<string, string> = {}) {
  const server = await createTestServer({ env: { ALLOW_SIGNUP: "true", ...env } });
  t = server;
  const owner = browser(server);
  await signUp(owner, "owner@example.com");
  const other = browser(server);
  await signUp(other, "other@example.com");
  return { server, owner, other };
}

async function workspace(b: Browser, name: string) {
  const created = (await (await b("/api/app/organizations", { json: { name } })).json()) as {
    organization: { id: string };
  };
  return created.organization.id;
}

type Listed = { id: string; available: boolean };
const offered = async (b: Browser, id: string) => {
  const { connectors } = (await (await b("/api/app/connectors/catalog")).json()) as { connectors: Listed[] };
  return connectors.find((c) => c.id === id)?.available ?? false;
};
const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;
type View = {
  redirectUri: string;
  readable: boolean;
  apps: { id: string; source: string | null; hint: string | null }[];
};
const appOf = (view: View, id: string) => view.apps.find((a) => a.id === id);

test("only the installation's first account reaches them: signed out 401, anyone else 404", async () => {
  const { server, owner, other } = await start();
  expect((await browser(server)("/api/app/server-apps")).status).toBe(401);
  expect((await other("/api/app/server-apps")).status).toBe(404);
  expect((await other("/api/app/server-apps/x", { method: "PUT", json: X_APP })).status).toBe(404);
  expect((await other("/api/app/server-apps/x", { method: "DELETE" })).status).toBe(404);
  const res = await owner("/api/app/server-apps");
  expect(res.status).toBe(200);
  const view = (await res.json()) as View;
  expect(view.redirectUri.endsWith("/api/app/connectors/oauth/callback")).toBe(true);
  expect(view.readable).toBe(true);
  expect(view.apps.map((a) => a.id)).toEqual([
    "x",
    "tiktok",
    "threads",
    "meta-ads",
    "github",
    "gitlab",
    "bitbucket",
    "linear",
    "sentry",
    "composio",
  ]);
  expect(view.apps.every((a) => a.source === null && a.hint === null)).toBe(true);
});

test("on Orbit itself nobody has them", async () => {
  const origin = "https://app.orbitteam.io";
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true", PUBLIC_URL: origin } });
  const first = browser(t);
  const signedUp = await first("/api/auth/sign-up/email", {
    json: { email: "first@example.com", password: "correct horse battery", name: "First" },
    origin,
  });
  expect(signedUp.status).toBe(200);
  expect((await first("/api/app/server-apps")).status).toBe(404);
  expect((await first("/api/app/server-apps/x", { method: "PUT", json: X_APP, origin })).status).toBe(404);
});

test("saved: X is offered in every workspace at once, by the client id's last 4 and in each log; removed: gone", async () => {
  const { server, owner, other } = await start();
  const acme = await workspace(owner, "Acme");
  await workspace(other, "Beta");
  expect(await offered(owner, "x")).toBe(false);

  const saved = await owner("/api/app/server-apps/x", {
    method: "PUT",
    json: { clientId: ` ${X_APP.clientId} `, clientSecret: `${SECRET}\n` },
  });
  expect(saved.status).toBe(200);
  const text = await saved.text();
  expect(text).not.toContain("do_not_leak");
  expect(appOf(JSON.parse(text) as View, "x")).toEqual({ id: "x", source: "settings", hint: "AbCd" });
  // Sealed: the row holds no secret in the clear, and names the services only.
  const [row] = await server.db.select().from(schema.instanceSecrets);
  expect(row?.name).toBe("connector_apps");
  expect(row?.keyHint).toBe("x");
  expect(JSON.stringify(row)).not.toContain("do_not_leak");

  // No restart: both workspaces' people are offered X now.
  expect(await offered(owner, "x")).toBe(true);
  expect(await offered(other, "x")).toBe(true);
  expect(await offered(owner, "tiktok")).toBe(false);
  const audit = await server.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "connector_app.saved"));
  expect(audit).toHaveLength(2);
  expect(audit.some((a) => a.orgId === acme)).toBe(true);
  expect(JSON.stringify(audit)).not.toContain("do_not_leak");

  // A second app joins the first in the same sealed row.
  const tiktok = await owner("/api/app/server-apps/tiktok", {
    method: "PUT",
    json: { clientId: "tt-key-9xYz", clientSecret: "tt_secret_do_not_leak" },
  });
  expect(appOf((await tiktok.json()) as View, "x")?.source).toBe("settings");
  expect(await offered(owner, "tiktok")).toBe(true);
  expect((await server.db.select().from(schema.instanceSecrets))[0]?.keyHint).toBe("x,tiktok");

  const removed = await owner("/api/app/server-apps/x", { method: "DELETE" });
  expect(removed.status).toBe(200);
  expect(appOf((await removed.json()) as View, "x")).toEqual({ id: "x", source: null, hint: null });
  expect(await offered(owner, "x")).toBe(false);
  expect(await offered(owner, "tiktok")).toBe(true);
  await owner("/api/app/server-apps/tiktok", { method: "DELETE" });
  expect(await server.db.select().from(schema.instanceSecrets)).toEqual([]);
});

test("what can't be an app is refused and nothing stored", async () => {
  const { server, owner } = await start();
  const put = (id: string, json: unknown) => owner(`/api/app/server-apps/${id}`, { method: "PUT", json });
  const spaced = await put("x", { clientId: "has a space", clientSecret: SECRET });
  expect(spaced.status).toBe(422);
  expect(await errorCode(spaced)).toBe("connector_app_invalid");
  expect((await put("x", { clientId: "“curly”", clientSecret: SECRET })).status).toBe(422);
  // Meta Ads signs in only through its configuration.
  expect((await put("meta-ads", { clientId: "1234567890", clientSecret: SECRET })).status).toBe(422);
  expect((await put("x", { clientId: "", clientSecret: SECRET })).status).toBe(400);
  expect((await put("slack", X_APP)).status).toBe(404);
  expect(await server.db.select().from(schema.instanceSecrets)).toEqual([]);
});

test("an app in the server's environment is shown, wins and can't be changed here", async () => {
  const { owner } = await start({ CONNECTOR_X_CLIENT_ID: "env-client-WxYz", CONNECTOR_X_CLIENT_SECRET: "env_secret" });
  const view = (await (await owner("/api/app/server-apps")).json()) as View;
  expect(appOf(view, "x")).toEqual({ id: "x", source: "env", hint: "WxYz" });
  expect(JSON.stringify(view)).not.toContain("env_secret");
  const put = await owner("/api/app/server-apps/x", { method: "PUT", json: X_APP });
  expect(put.status).toBe(409);
  expect(await errorCode(put)).toBe("connector_app_env");
  expect((await owner("/api/app/server-apps/x", { method: "DELETE" })).status).toBe(409);
  expect(await offered(owner, "x")).toBe(true);
});

test("Composio's key (ADR 0271 addendum): its webhook secret may stay empty, every other app still needs one", async () => {
  const { owner } = await start();
  const key = await owner("/api/app/server-apps/composio", {
    method: "PUT",
    json: { clientId: "ak_composio_project_9Zq1", clientSecret: "" },
  });
  expect(key.status).toBe(200);
  expect(appOf((await key.json()) as View, "composio")).toEqual({ id: "composio", source: "settings", hint: "9Zq1" });
  const x = await owner("/api/app/server-apps/x", { method: "PUT", json: { clientId: "x-client", clientSecret: "" } });
  expect(x.status).toBe(422);
});
