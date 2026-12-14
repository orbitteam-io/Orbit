/**
 * Disposable, loopback-only preview with the real web build, app routes and migrations.
 * Both authenticated accounts belong to this in-memory fixture.
 * No inherited cookies, real database or real models. Use synthetic inputs only.
 */

import { resolve } from "node:path";
import { dinnerFromText } from "@cyryx-orbit/client/lib/dining";
import { eq, schema } from "@cyryx-orbit/db";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "../apps/server/test/harness";
import { seedChannelPilot } from "./pilot-channel-fixture";
import { seedMonitorPilot } from "./pilot-monitor-fixture";

if (process.env.TEST_DATABASE_URL || process.env.NODE_ENV === "production")
  throw new Error("Use the in-memory test environment");
const port = Number(process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? 4389);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Choose a local port");
const origin = "http://127.0.0.1:" + port;
const build = resolve(import.meta.dir, "../apps/web/dist");
if (!(await Bun.file(resolve(build, "index.html")).exists())) throw new Error("Build the web app first");
const server = await createTestServer({
  webDir: build,
  http: (async () => {
    throw new Error("Local demonstration only");
  }) as unknown as typeof fetch,
  signedBlobs: false,
  env: {
    PUBLIC_URL: origin,
    EXTRA_TRUSTED_ORIGINS: "http://localhost:3000",
    ORBIT_SECRET: crypto.randomUUID() + crypto.randomUUID(),
    ORBIT_PILOT_FEATURES:
      "lens,team,send,meetings,dining,dining-write,growth,reports,commerce,ingest,governance,monitor,desk",
    ORBIT_TASK_BUDGET_CENTS: "100",
  },
  reply: () => ({
    chunks: [
      "Orbit Labs · Simulação local. Nenhum modelo externo foi chamado. Esta resposta de teste não interpreta o conteúdo.",
    ],
  }),
});
const owner = browser(server, origin);
await signUp(owner, "pilot@example.com");
const { orgId, agentId, channelId, credentialId } = await seedOrg(owner);
for (const name of ["Atlas", "Nova"]) {
  const result = await owner("/api/app/organizations/" + orgId + "/agents", {
    json: { name, handle: name.toLowerCase(), credentialId, model: "claude-sonnet-5-5", monthlyBudgetUsd: 50 },
  });
  if (!result.ok) throw new Error("Pilot team setup failed");
}
await seedChannelPilot(server, owner, orgId, agentId);
await seedMonitorPilot(server, owner, orgId);
const account = (await (await owner("/api/app/me")).json()) as { user: { id: string } };
await server.db.insert(schema.messages).values({
  orgId,
  channelId,
  authorType: "person",
  authorUserId: account.user.id,
  body: "Projeto Orion. A equipe aprovou USD 150 para revisar a campanha.",
});
const colleague = await joinByInvitation(server, owner, orgId, "reviewer@example.com");
await server.db
  .update(schema.organizations)
  .set({ name: "Teste local · Dados fictícios" })
  .where(eq(schema.organizations.id, orgId));
const page = "/org/" + orgId + "/pilot";
const rows = Array.from({ length: 3 }, (_, i) => {
  const id = crypto.randomUUID();
  const createdAt = new Date(Date.now() - (i + 1) * 3600000);
  return {
    id,
    agentId,
    orgId,
    channelId,
    hop: 1,
    status: "done" as const,
    trigger: "mention" as const,
    threadRootId: id,
    triggerMessageId: id,
    createdAt,
    finishedAt: new Date(createdAt.getTime() + ([8500, 22300, 9100][i] ?? 9100)),
  };
});
await server.db.insert(schema.agentRuns).values(rows);
await server.db.insert(schema.usageRecords).values(
  rows.slice(0, 2).map((run, i) => ({
    orgId,
    agentId,
    runId: run.id,
    provider: "fixture",
    model: "fixture",
    requestedModel: "fixture",
    inputTokens: 10,
    outputTokens: 3,
    costNanoUsd: 10000000 * (i + 1),
  })),
);
const api = "/api/app/organizations/" + orgId + "/";
const read = new Set([
  page,
  "/api/app/auth-config",
  "/api/app/me",
  "/api/auth/get-session",
  "/api/instance",
  "/manifest.webmanifest",
  "/favicon.ico",
  "/apple-touch-icon.png",
  ...[
    "boot",
    "agents",
    "former-agents",
    "members",
    "channels",
    "dms",
    "roles",
    "agent-status",
    "active-runs",
    "approvals",
    "notifications/count",
    "unread-threads",
    "machines/outages",
    "me/sidebar/view",
    "lens",
    "master/dining/bookings",
    "master/team",
    "master/rounds",
    "master/meetings",
    "master/reports",
    "master/growth",
    "master/commerce",
    "master/governance",
    "master/monitor",
  ].map((x) => api + x),
]);
const write = new Set(
  [
    "lens",
    "master/meetings",
    "master/meetings/inbox",
    "master/team",
    "master/rounds",
    "master/growth",
    "master/commerce",
    "master/governance",
    "orbi-copy/install",
    "master/growth/inbox",
    ...["search", "holds", "release", "bookings", "verify", "calendar"].map((x) => "master/dining/" + x),
  ].map((x) => api + x),
);
const agentPath = (path: string) =>
  path.startsWith(api + "master/team/") && /^[0-9a-f-]{36}(?:\/desk)?$/.test(path.slice((api + "master/team/").length));
const booking = (path: string) =>
  path.startsWith(api + "master/dining/bookings/") &&
  /^[a-zA-Z0-9-]{1,100}$/.test(path.slice((api + "master/dining/bookings/").length));
const resources = /^\/(assets|fonts|locales|icons)\/[a-zA-Z0-9_./@-]+$/;
const start = "/start/" + crypto.randomUUID();
const second = "/start/" + crypto.randomUUID();
const key = "labs_" + crypto.randomUUID().replaceAll("-", "") + "=";
const cookie = key + crypto.randomUUID();
const otherCookie = key + crypto.randomUUID();
const launches = new Map([
  [start, cookie],
  [second, otherCookie],
]);
const sessions = new Map([
  [cookie, owner],
  [otherCookie, colleague],
]);
const blocked = () => new Response("Local pilot only", { status: 403 });
async function servePilot(request: Request) {
  const { pathname, origin: target } = new URL(request.url);
  const from = request.headers.get("origin");
  const site = request.headers.get("sec-fetch-site");
  if (target !== origin || request.headers.get("host") !== origin.slice(7) || (from && from !== origin))
    return blocked();
  if (site && !["none", "same-origin"].includes(site)) return blocked();
  const browserCookies = request.headers.get("cookie")?.split(/;\s*/) ?? [];
  const viewer = sessions.get(browserCookies.find((v) => v.startsWith(key)) ?? "");
  const ticket = launches.get(pathname);
  if (ticket && request.method === "GET") {
    if (viewer)
      return new Response("Abra este segundo link em uma janela privada ou em outro navegador.", {
        status: 409,
        headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
      });
    launches.delete(pathname);
    return new Response(null, {
      status: 303,
      headers: {
        location: origin + page,
        "set-cookie": ticket + "; Path=/; Max-Age=7200; HttpOnly; SameSite=Strict",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
      },
    });
  }
  if (!viewer) return blocked();
  if (pathname === "/") return Response.redirect(origin + page, 302);
  if (request.method === "GET" || request.method === "HEAD") {
    if (!read.has(pathname) && !resources.test(pathname) && !agentPath(pathname) && !booking(pathname))
      return blocked();
  } else if (request.method !== "POST" || from !== origin || (!write.has(pathname) && !agentPath(pathname)))
    return blocked();
  const headers = new Headers(request.headers);
  headers.set("cookie", viewer.cookie());
  headers.delete("authorization");
  headers.delete("x-orbit-client");
  const result = await server.app.fetch(new Request(request, { headers }));
  if (
    result.status === 201 &&
    request.method === "POST" &&
    (pathname.endsWith("/desk") || pathname.endsWith("/rounds"))
  )
    await server.drain();
  const response = new Response(result.body, { status: result.status, headers: result.headers });
  response.headers.delete("set-cookie");
  response.headers.set("cache-control", "no-store");
  response.headers.set("referrer-policy", "no-referrer");
  response.headers.append(
    "Content-Security-Policy",
    "frame-ancestors 'none'; connect-src 'self'; img-src 'self' data: blob:; form-action 'self'; object-src 'none'",
  );
  return response;
}
if (process.argv.includes("--check")) {
  try {
    const launch = () => servePilot(new Request(origin + start, { headers: { host: origin.slice(7) } }));
    const first = await launch();
    if (
      first.status !== 303 ||
      !first.headers.get("set-cookie")?.startsWith(cookie + ";") ||
      (await launch()).status !== 403 ||
      (await servePilot(new Request(origin + page, { headers: { host: origin.slice(7) } }))).status !== 403
    )
      throw new Error("Invalid temporary session");
    const session = { host: origin.slice(7), cookie };
    const colleagueStart = await servePilot(new Request(origin + second, { headers: { host: origin.slice(7) } }));
    if (!colleagueStart.headers.get("set-cookie")?.startsWith(otherCookie + ";"))
      throw new Error("Missing reviewer session");
    const person = async (token: string) => {
      const result = await servePilot(
        new Request(origin + api + "master/team", { headers: { ...session, cookie: token } }),
      );
      return ((await result.json()) as { userId: string }).userId;
    };
    const a = await person(cookie),
      b = await person(otherCookie);
    if (!a || !b || a === b) throw new Error("Missing separate reviewer account");
    console.log("OK two separate sessions in the same workspace");
    const checks = [
      page,
      "/api/app/auth-config",
      "/api/app/me",
      api + "boot?parts=channels,agents,members,approvals,roles",
      ...[
        "lens",
        "master/dining/bookings",
        "master/team",
        "master/meetings",
        "master/reports",
        "master/growth",
        "master/commerce",
        "master/governance",
      ].map((s) => "/api/app/organizations/" + orgId + "/" + s),
    ];
    for (const path of checks) {
      const result = await servePilot(new Request(origin + path, { headers: session }));
      if (!result.ok) throw new Error(path + " returned " + result.status);
      const content = await result.text();
      if (path === page ? !content.toLowerCase().includes("<!doctype html") : !content.startsWith("{"))
        throw new Error("Invalid response at " + path);
      if (result.headers.has("set-cookie")) throw new Error("Test session exposed to browser");
      if (path === page) {
        const bundle = content.match(/src="(\/assets\/main-[\w-]+\.js)"/)?.[1];
        if (!bundle) throw new Error("Missing application script");
        const js = await servePilot(new Request(origin + bundle, { headers: session }));
        if (!js.ok || !js.headers.get("content-type")?.includes("javascript"))
          throw new Error("Application script unavailable");
        await js.body?.cancel();
      }
      console.log("OK", path.replace(orgId, "[workspace]"));
    }
    const workPath = origin + api + "master/team/" + agentId + "/desk";
    const sendTask = await servePilot(
      new Request(workPath, {
        method: "POST",
        headers: { ...session, origin, "content-type": "application/json" },
        body: JSON.stringify({ requestId: crypto.randomUUID(), body: "Prepare a checklist." }),
      }),
    );
    const workView = await servePilot(new Request(workPath, { headers: session }));
    const work = (await workView.json()) as { messages: { mine: boolean }[]; run: { status: string } };
    if (!sendTask.ok || !workView.ok || !work.messages.some((m) => !m.mine) || work.run?.status !== "done")
      throw new Error("Missing agent response");
    console.log("OK checked DM, task run and assistant reply (fixture model)");
    const directory = await servePilot(new Request(origin + api + "master/team", { headers: session }));
    const orbis = ((await directory.json()) as { agents: { id: string }[] }).agents;
    const endpoint = origin + api + "master/rounds";
    const id = crypto.randomUUID();
    const job = {
      id,
      tasks: orbis.slice(0, 3).map((a, i) => ({ agentId: a.id, text: "Prepare launch task " + (i + 1) })),
    };
    const roundStart = await servePilot(
      new Request(endpoint, {
        method: "POST",
        headers: { ...session, origin, "content-type": "application/json" },
        body: JSON.stringify(job),
      }),
    );
    const check = await servePilot(new Request(endpoint + "?id=" + id, { headers: session }));
    const combined = (await check.json()) as { tasks?: { status: string; body?: string }[] };
    if (
      roundStart.status !== 201 ||
      combined.tasks?.length !== 3 ||
      combined.tasks.some((x) => x.status !== "done" || !x.body)
    )
      throw new Error("No team delivery " + roundStart.status + " " + check.status);
    console.log("OK three separate private tasks and combined results (fixture model)");
    const monitor = origin + api + "master/monitor";
    const signals = await servePilot(new Request(monitor, { headers: session }));
    const sample = (await signals.json()) as { events: { provider: string }[] };
    if (
      !signals.ok ||
      sample.events
        .map((e) => e.provider)
        .sort()
        .join() !== "linear,pagerduty"
    )
      throw new Error("Missing local monitor samples");
    const memberSignals = await servePilot(new Request(monitor, { headers: { ...session, cookie: otherCookie } }));
    if (memberSignals.status !== 403) throw new Error("Monitor visible to a non-admin");
    console.log("OK synthetic Linear and PagerDuty receipts restricted to the owner");
    const target = await servePilot(new Request(origin + api + "lens", { headers: session })).then(
      async (r) => ((await r.json()) as { agents: { target: string }[] }).agents[0]?.target,
    );
    const lookup = await servePilot(
      new Request(origin + api + "lens", {
        method: "POST",
        headers: { ...session, origin, "content-type": "application/json" },
        body: JSON.stringify({ mode: "lookup", target, source: "message", query: "Orion" }),
      }),
    );
    if (!lookup.ok || !(await lookup.text()).includes("Orion")) throw new Error("Missing sample workspace result");
    console.log("OK Lens source in the shared channel");
    const search = await servePilot(
      new Request(origin + api + "master/dining/search", {
        method: "POST",
        headers: { ...session, origin, "content-type": "application/json" },
        body: JSON.stringify(dinnerFromText("Dinner for six in SF on Friday at 7 pm")),
      }),
    );
    if (search.status !== 200) throw new Error("Local search failed " + search.status);
    await search.json();
    console.log("OK simulated inventory request, one-time login and static application");
    const spoof = "https://example.invalid";
    for (const req of [
      new Request(origin + page, { headers: { host: "example.invalid" } }),
      new Request(origin + page, { headers: { host: origin.slice(7), origin: spoof } }),
      new Request(origin + "/api/auth/get-session", { headers: { ...session, "sec-fetch-site": "cross-site" } }),
      new Request(origin + "/api/app/organizations", { method: "POST", headers: { ...session, origin } }),
    ]) {
      if ((await servePilot(req)).status !== 403) throw new Error("Preview boundary failure");
    }
    console.log("OK blocked unexpected hosts, origins and unrelated writes");
  } finally {
    await server.close();
  }
  process.exit(0);
}
const preview = Bun.serve({ hostname: "127.0.0.1", port, fetch: servePilot });
console.log("Orbit Labs ready at " + origin + start + " · synthetic data only · expires in 2 hours.");
console.log("Colega de teste (cole em outra janela privada) " + origin + second);
if (process.argv.includes("--open") && process.platform === "win32") {
  try {
    const browser = Bun.spawn(["rundll32.exe", "url.dll,FileProtocolHandler", origin + start], {
      stdout: "ignore",
      stderr: "ignore",
    });
    browser.unref();
  } catch {
    console.log("Abra o link acima no navegador.");
  }
}
async function shutdown() {
  await preview.stop(true);
  await server.close();
  process.exit(0);
}
setTimeout(() => void shutdown(), 7200000);
process.once("SIGINT", () => void shutdown());
