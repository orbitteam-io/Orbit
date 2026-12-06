import { afterEach, describe, expect, test } from "bun:test";
import { createLogger } from "../src/logger";
import { createOperatorApp } from "../src/operator/app";
import { browser, createTestServer, joinByInvitation, signUp, type TestServer } from "./harness";

const TOKEN = "operator-test-token-".padEnd(48, "x");

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

/** The installation's owner (its first account) with a workspace, and a workspace admin who isn't the owner. */
async function people(server: TestServer) {
  const owner = browser(server);
  await signUp(owner, "owner@example.com");
  const res = await owner("/api/app/organizations", { json: { name: "Acme", context: "Acme builds rockets." } });
  const { organization } = (await res.json()) as { organization: { id: string } };
  const admin = await joinByInvitation(server, owner, organization.id, "admin@example.com", { role: "admin" });
  const member = await joinByInvitation(server, owner, organization.id, "bia@example.com");
  return { owner, admin, member, orgId: organization.id };
}

type Member = { email: string; founding: boolean };
const foundingIn = async (b: ReturnType<typeof browser>, orgId: string) =>
  Object.fromEntries(
    ((await (await b(`/api/app/organizations/${orgId}/members`)).json()) as { members: Member[] }).members.map((m) => [
      m.email,
      m.founding,
    ]),
  );

describe("Founding Orbis, end to end over HTTP", () => {
  test("someone who isn't the installation's owner can't grant it, a workspace admin included, nor read the list", async () => {
    t = await createTestServer();
    const { admin, member, orgId } = await people(t);
    for (const b of [admin, member]) {
      const grant = await b("/api/app/founding-orbis", { json: { change: "grant", emails: ["bia@example.com"] } });
      expect(grant.status).toBe(403);
      expect(await grant.json()).toMatchObject({ error: { code: "founding.not_owner" } });
      expect((await b("/api/app/founding-orbis")).status).toBe(403);
    }
    // Nobody grants themselves either.
    const self = await member("/api/app/founding-orbis", { json: { change: "grant", emails: ["bia@example.com"] } });
    expect(self.status).toBe(403);
    expect(await foundingIn(admin, orgId)).toEqual({
      "owner@example.com": false,
      "admin@example.com": false,
      "bia@example.com": false,
    });
    expect((await browser(t)("/api/app/founding-orbis")).status).toBe(401);
  });

  test("the owner grants it to an address; members see the badge until the person hides it", async () => {
    t = await createTestServer();
    const { owner, member, admin, orgId } = await people(t);
    expect(await (await member("/api/app/me")).json()).toMatchObject({
      user: { founding: false, showFoundingBadge: true, grantsFounding: false },
    });
    expect(await (await owner("/api/app/me")).json()).toMatchObject({ user: { grantsFounding: true } });

    const grant = await owner("/api/app/founding-orbis", {
      json: { change: "grant", emails: ["Bia@example.com", "later@example.com", "nope"] },
    });
    expect(await grant.json()).toEqual({ changed: 2, unchanged: 0, added: 2, accounts: 1, invalid: [2] });

    const list = (await (await owner("/api/app/founding-orbis?founding=only")).json()) as {
      total: number;
      entries: { email: string; founding: boolean; grantedBy: string | null; hasAccount: boolean }[];
    };
    expect(list.total).toBe(2);
    expect(list.entries.map((e) => [e.email, e.founding, e.grantedBy, e.hasAccount])).toEqual([
      ["bia@example.com", true, "owner", true],
      ["later@example.com", true, "owner", false],
    ]);

    expect((await foundingIn(admin, orgId))["bia@example.com"]).toBe(true);
    expect(await (await member("/api/app/me")).json()).toMatchObject({ user: { founding: true } });

    expect((await member("/api/app/me/founding", { method: "PUT", json: { show: false } })).status).toBe(204);
    expect((await foundingIn(admin, orgId))["bia@example.com"]).toBe(false);
    const seen = (await (await admin(`/api/app/organizations/${orgId}/people`)).json()) as { people: Member[] };
    expect(seen.people.find((p) => p.email === "bia@example.com")?.founding).toBe(false);

    await owner("/api/app/founding-orbis", { json: { change: "revoke", emails: ["bia@example.com"] } });
    await member("/api/app/me/founding", { method: "PUT", json: { show: true } });
    expect((await foundingIn(admin, orgId))["bia@example.com"]).toBe(false);
  });

  test("the operator API marks too, and sends the Founding Orbis first", async () => {
    t = await createTestServer({ env: { OPERATOR_API_TOKEN: TOKEN } });
    const server = t;
    const app = createOperatorApp(
      { db: server.db, config: server.config, version: "test", log: createLogger("error"), emails: true },
      TOKEN,
    );
    const op = (method: string, path: string, json?: unknown) =>
      app.request(`/api/operator/v1${path}`, {
        method,
        headers: { authorization: `Bearer ${TOKEN}`, ...(json ? { "content-type": "application/json" } : {}) },
        body: json ? JSON.stringify(json) : undefined,
      });
    await op("POST", "/waitlist/import", {
      entries: [
        { email: "first@example.com", joinedAt: "2026-01-01T00:00:00Z" },
        { email: "second@example.com", joinedAt: "2026-01-02T00:00:00Z" },
      ],
    });
    expect(
      await (await op("POST", "/founding-orbis", { change: "grant", emails: ["second@example.com"] })).json(),
    ).toEqual({ changed: 1, unchanged: 0, added: 0, accounts: 0, invalid: [] });
    const next = (await (await op("GET", "/waitlist/next")).json()) as {
      entries: { email: string; founding: boolean }[];
    };
    expect(next.entries.map((e) => [e.email, e.founding])).toEqual([
      ["second@example.com", true],
      ["first@example.com", false],
    ]);
    const only = (await (await op("GET", "/waitlist/next?founding=only")).json()) as { entries: { email: string }[] };
    expect(only.entries.map((e) => e.email)).toEqual(["second@example.com"]);
  });
});
