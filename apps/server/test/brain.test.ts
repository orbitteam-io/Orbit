import { afterEach, beforeEach, expect, test } from "bun:test";
import { browser, createTestServer, ORIGIN, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({
    reply: () => ({ chunks: [JSON.stringify({ answer: "The launch is on Friday [1].", used: [1] })] }),
  });
});
afterEach(() => t.close());

test("the Second Brain over the API: keep, read, ask, import (ADR 0310)", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}/brain${path}`, init);

  const made = await api("/notes", {
    method: "POST",
    json: { body: "The launch is on Friday #launch", scope: "team" },
  });
  expect(made.status).toBe(201);
  const note = (await made.json()) as { id: string; scope: string };
  expect(note.scope).toBe("team");
  expect((await api("/notes", { method: "POST", json: { body: " " } })).status).toBe(400);

  const list = (await (await api("/notes?q=launch")).json()) as { notes: { id: string }[]; more: boolean };
  expect(list.notes.map((n) => n.id)).toEqual([note.id]);
  expect((await api(`/notes/${note.id}`, { method: "PATCH", json: { title: "Launch day" } })).status).toBe(200);

  const asked = (await (await api("/ask", { method: "POST", json: { question: "When is the launch?" } })).json()) as {
    answer: string;
    sources: { id: string }[];
  };
  expect(asked.answer).toBe("The launch is on Friday [1].");
  expect(asked.sources.map((s) => s.id)).toEqual([note.id]);

  const form = new FormData();
  form.set("source", "files");
  form.set("scope", "personal");
  form.set("name", "notes");
  form.append("file", new File(["# Ideas\nMore ideas"], "Ideas.md", { type: "text/markdown" }));
  const imported = await t.app.request(`/api/app/organizations/${orgId}/brain/imports`, {
    method: "POST",
    headers: { cookie: owner.cookie(), origin: ORIGIN },
    body: form,
  });
  expect(imported.status).toBe(201);
  const row = (await imported.json()) as { id: string; notes: number };
  expect(row.notes).toBe(1);
  expect(((await (await api("/imports")).json()) as { imports: unknown[] }).imports).toHaveLength(1);
  expect((await api(`/imports/${row.id}`, { method: "DELETE" })).status).toBe(204);

  expect((await api("/topics")).status).toBe(200);
  expect((await api("/graph")).status).toBe(200);
  expect((await api("/brief?period=day&language=en")).status).toBe(200);
  expect((await api(`/notes/${note.id}`, { method: "DELETE" })).status).toBe(204);
});

test("building the Handbook with Kepler over the API opens Kepler's DM (ADR 0310 addendum)", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const start = (json: unknown) =>
    owner(`/api/app/organizations/${orgId}/brain/handbook-start`, { method: "POST", json });
  expect((await start({ answers: { what: "x".repeat(2001) } })).status).toBe(400);
  const res = await start({ answers: { what: "We sell furniture." }, website: "acme.example" });
  expect(res.status).toBe(201);
  const out = (await res.json()) as { channelId: string; agentId: string };
  expect(out.channelId).toBeString();
  expect(out.agentId).toBeString();
});
