import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { schema } from "@cyryx-orbit/db";
import { loggedPath } from "../src/logger";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({ reply: () => ({ chunks: ["Feito."] }) });
});
afterEach(() => t.close());

test("routines API: parse, create, run now, history, pause", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId, agentId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);

  expect(await (await api("/routines/parse-schedule", { json: { phrase: "dias úteis às 9h" } })).json()).toMatchObject({
    ok: true,
    cron: "0 9 * * 1-5",
    description: "Every week, on weekdays, at 09:00 (UTC)",
    timezone: "UTC",
    rule: { freq: "weekly", byWeekday: ["MO", "TU", "WE", "TH", "FR"], times: ["09:00"] },
  });
  // A locale doesn't change it (descriptions are English).
  expect(
    await (await api("/routines/parse-schedule", { json: { phrase: "dias úteis às 9h", locale: "en" } })).json(),
  ).toMatchObject({ ok: true, description: "Every week, on weekdays, at 09:00 (UTC)" });
  const created = await api("/routines", {
    json: {
      agentId,
      prompt: "Resuma o dia",
      target: { type: "channel", channelId },
      trigger: { type: "schedule", phrase: "dias úteis às 9h" },
    },
  });
  expect(created.status).toBe(201);
  const routine = (await created.json()) as { id: string; active: boolean; nextRunAt: string };
  expect(routine.active).toBe(true);
  await api(`/routines/${routine.id}/run`, { json: {} });
  await t.drain();
  const runs = (await (await api(`/routines/${routine.id}/runs`)).json()) as { runs: { status: string }[] };
  // Background work that handed nothing off: silent (nothing posted in the channel).
  expect(runs.runs.map((r) => r.status)).toEqual(["silent"]);
  const paused = await api(`/routines/${routine.id}`, { method: "PATCH", json: { active: false } });
  expect(await paused.json()).toMatchObject({ active: false, nextRunAt: null });
});

test("webhooks: signature checked; a GitHub PR opened fires the routine listening to it", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId, agentId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  await api("/routines", {
    json: {
      agentId,
      prompt: "Revise o PR novo.",
      target: { type: "channel", channelId },
      trigger: { type: "event", event: "github.pr_opened" },
    },
  });
  const hook = (await (await api("/webhooks", { json: { provider: "github" } })).json()) as {
    url: string;
    secret: string;
  };
  const path = new URL(hook.url).pathname;
  const payload = JSON.stringify({
    action: "opened",
    repository: { full_name: "acme/app" },
    pull_request: { number: 7, title: "Fix login", html_url: "https://github.com/acme/app/pull/7" },
  });
  const sign = (secret: string) => `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;
  const send = (signature: string) =>
    t.app.request(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "pull_request",
        "x-hub-signature-256": signature,
      },
      body: payload,
    });
  expect((await send(sign("wrong"))).status).toBe(401);
  const ok = await send(sign(hook.secret));
  expect(ok.status).toBe(202);
  expect(await ok.json()).toMatchObject({ event: "github.pr_opened", fired: 1 });
  await t.drain();
  // The event stays in the routine run (the context gives it to the model as outside data).
  const run = (await t.db.select().from(schema.routineRuns)).find((r) => r.event?.type === "github.pr_opened");
  expect(run?.event).toMatchObject({ summary: "PR #7 opened in acme/app: Fix login" });
  expect((await t.db.select().from(schema.messages)).some((m) => m.meta.routineBrief !== undefined)).toBe(true);
});

test("the schedule parsers need org membership even when a timezone is given", async () => {
  // A second account needs sign-up open (the first account closes it otherwise).
  await t.close();
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" }, reply: () => ({ chunks: ["Feito."] }) });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);

  // An authenticated user who is not a member of this org.
  const outsider = browser(t);
  await signUp(outsider, "outsider@example.com");

  // A supplied timezone used to skip the only path that checked membership.
  for (const path of ["parse-schedule", "parse-rule"]) {
    const res = await outsider(`/api/app/organizations/${orgId}/routines/${path}`, {
      json: { phrase: "weekdays at 9", timezone: "America/Sao_Paulo" },
    });
    expect(res.status).toBe(403);
  }

  // Not signed in at all.
  const anon = browser(t);
  const r = await anon(`/api/app/organizations/${orgId}/routines/parse-schedule`, {
    json: { phrase: "weekdays at 9", timezone: "America/Sao_Paulo" },
  });
  expect(r.status).toBe(401);
});

test("calendar subscription imports only times, updates in place and revokes", async () => {
  const owner = browser(t),
    anon = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId, agentId } = await seedOrg(owner);
  const base = "/api/app/organizations/" + orgId + "/routines";
  const endpoint = base + "/calendar-link";
  const at = (h: number) => ({ type: "schedule", phrase: "dias úteis às " + h + "h" });
  const res = await owner(base, {
    json: {
      agentId,
      prompt: "private-9321",
      target: { type: "channel", channelId },
      trigger: at(9),
    },
  });
  expect(res.status).toBe(201);
  const item = (await res.json()) as { id: string };
  expect((await anon(endpoint, { json: {} })).ok).toBe(false);
  async function issue() {
    const r = await owner(endpoint, { json: {} });
    expect(r.status).toBe(200);
    return "/api/app/routine-calendar/" + ((await r.json()) as { token: string }).token + ".ics";
  }
  async function read(url: string, hour: string) {
    const r = await anon(url);
    expect(r.headers.get("content-type")).toContain("text/calendar");
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
    const text = await r.text();
    expect(text).not.toContain(url.split("/").at(-1)?.slice(0, 64) ?? "");
    for (const s of ["private-9321", orgId, agentId, channelId, item.id, "owner@example.com"])
      expect(text).not.toContain(s);
    const lines = text.split("\r\n");
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines.at(-2)).toBe("END:VCALENDAR");
    expect(lines.filter((l) => l === "BEGIN:VEVENT")).toHaveLength(1);
    const fields = Object.fromEntries(lines.map((l) => l.split(":")));
    expect(fields.DTSTART).toMatch(new RegExp("^[0-9]{8}T" + hour + "0000Z$"));
    expect(fields.UID).toBeTruthy();
    return fields.UID;
  }
  const old = await issue();
  expect(loggedPath(old)).toBe("/api/app/routine-calendar/…");
  expect(loggedPath("/api/hooks/example")).toBe("/api/hooks/…");
  expect(loggedPath(base)).toBe(base);
  expect((await anon(old + "?unexpected=1")).status).toBe(404);
  const uid = await read(old, "09");
  const updated = await owner(base + "/" + item.id, {
    method: "PATCH",
    json: {
      trigger: { type: "schedule", rule: { freq: "daily", times: ["18:00"], timezone: "UTC" } },
    },
  });
  expect(await updated.json()).toMatchObject({ active: true });
  expect(await read(old, "18")).toBe(uid);
  const current = await issue();
  expect((await anon(old)).status).toBe(404);
  await read(current, "18");
  expect((await anon(endpoint, { method: "DELETE" })).ok).toBe(false);
  expect((await owner(endpoint, { method: "DELETE" })).ok).toBe(true);
  expect((await anon(current)).status).toBe(404);
});

test("preflight accepts only channel predicates and removes them explicitly", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId, agentId } = await seedOrg(owner);
  const path = "/api/app/organizations/" + orgId + "/routines";
  const res = await owner(path, {
    json: {
      agentId,
      prompt: "Resuma o dia",
      target: { type: "channel", channelId },
      trigger: { type: "schedule", phrase: "dias úteis às 9h" },
    },
  });
  const { id } = (await res.json()) as { id: string };
  const patch = (json: object) => owner(path + "/" + id, { method: "PATCH", json });
  expect((await patch({ preflight: "invalid()" })).ok).toBe(false);
  const preflight = "new(channel.posts)";
  expect(await (await patch({ preflight })).json()).toMatchObject({ preflight });
  expect((await patch({ target: { type: "dm" } })).ok).toBe(false);
  expect(await (await patch({ preflight: null })).json()).toMatchObject({ preflight: null });
});
