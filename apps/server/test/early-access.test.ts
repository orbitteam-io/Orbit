import { afterEach, expect, test } from "bun:test";
import { schema } from "@cyryx-orbit/db";
import { setSignupMode } from "@cyryx-orbit/engine";
import { createLogger } from "../src/logger";
import { createOperatorApp } from "../src/operator/app";
import {
  type Browser,
  browser,
  createTestServer,
  GOOGLE_BACK,
  GOOGLE_ENV,
  googleSignIn,
  signUp,
  type TestServer,
} from "./harness";

const TOKEN = "operator-test-token-".padEnd(48, "x");
const PASSWORD = "correct horse battery";

let current: TestServer | undefined;
afterEach(async () => {
  await current?.close();
  current = undefined;
});

async function server(env: Record<string, string> = {}, options: { unconfirmedSignUps?: boolean } = {}) {
  current = await createTestServer({ ...options, env: { OPERATOR_API_TOKEN: TOKEN, ...env } });
  return current;
}

/** The operator API of `t`, as the Cloud's console calls it. */
function operator(t: TestServer, emails = true) {
  const app = createOperatorApp(
    { db: t.db, config: t.config, version: "test", log: createLogger("error"), emails },
    TOKEN,
  );
  return (method: string, path: string, json?: unknown) =>
    app.request(`/api/operator/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${TOKEN}`, ...(json ? { "content-type": "application/json" } : {}) },
      body: json ? JSON.stringify(json) : undefined,
    });
}

const signUpWith = (b: Browser, email: string, access?: string) =>
  b("/api/auth/sign-up/email", {
    json: { email, password: PASSWORD, name: email.split("@")[0] },
    headers: access ? { "x-early-access": access } : {},
  });

const lookUp = async (b: Browser, email: string, access?: string) => {
  const res = await b("/api/app/sign-in-options", { json: { email, ...(access ? { access } : {}) } });
  expect(res.status).toBe(200);
  return res.json();
};

async function me(b: Browser) {
  const res = await b("/api/app/me");
  expect(res.status).toBe(200);
  return ((await res.json()) as { user: { canCreateWorkspace: boolean; emailVerified: boolean } }).user;
}

/** The link that confirms `email`, from the latest confirmation email sent to it. */
async function confirmationLink(t: TestServer, email: string) {
  await t.drain();
  const text = t.email.sent.filter((m) => m.to[0] === email && m.text.includes("/verify-email")).at(-1)?.text;
  const link = new URL(/https?:\/\/\S+\/api\/auth\/verify-email\S*/.exec(text ?? "")?.[0] ?? "");
  return `${link.pathname}${link.search}`;
}

/** Whether the sign-in page and `/api/instance` say anyone may sign up. */
const shown = async (t: TestServer) => ({
  signupOpen: ((await (await browser(t)("/api/app/auth-config")).json()) as { signupOpen: boolean }).signupOpen,
  signup: ((await (await browser(t)("/api/instance")).json()) as { signup: string }).signup,
});

const CLOUD = "https://app.orbitteam.io";

/** A browser at Orbit Cloud's address: sign-in and writes check the `Origin`. */
function cloudBrowser(t: TestServer): Browser {
  const b = browser(t);
  return Object.assign((path: string, init: Parameters<Browser>[1] = {}) => b(path, { origin: CLOUD, ...init }), {
    cookie: b.cookie,
  });
}

/** Makes a workspace and finishes setting it up (one still being set up comes back instead of a new one). */
async function makeWorkspace(b: Browser, name: string) {
  const res = await b("/api/app/organizations", { json: { name } });
  if (res.status === 201) {
    const { organization } = (await res.clone().json()) as { organization: { id: string } };
    await b(`/api/app/organizations/${organization.id}/onboarding`, { method: "PATCH", json: { finished: true } });
  }
  return res;
}

test("the sign-up mode is live: open lets anyone in at once, and back to invitation only closes it", async () => {
  const t = await server();
  const op = operator(t);
  await signUp(browser(t), "owner@acme.test");
  expect(await shown(t)).toEqual({ signupOpen: false, signup: "invite" });
  expect(await (await op("GET", "/signup")).json()).toEqual({
    mode: "invite",
    forcedOpen: false,
    changedAt: null,
    emails: true,
  });

  const opened = await op("PUT", "/signup", { mode: "open" });
  expect(opened.status).toBe(200);
  const body = (await opened.json()) as { mode: string; changedAt: string };
  expect(body).toMatchObject({ mode: "open", forcedOpen: false, emails: true });
  expect(Date.parse(body.changedAt)).toBeGreaterThan(Date.now() - 60_000);
  expect(await shown(t)).toEqual({ signupOpen: true, signup: "open" });
  expect((await signUpWith(browser(t), "anyone@acme.test")).status).toBe(200);
  // Setting it again changes nothing.
  expect(await (await op("PUT", "/signup", { mode: "open" })).json()).toEqual(body);

  expect((await op("PUT", "/signup", { mode: "invite" })).status).toBe(200);
  expect(await shown(t)).toEqual({ signupOpen: false, signup: "invite" });
  expect((await signUpWith(browser(t), "late@acme.test")).status).toBe(403);
});

test("ALLOW_SIGNUP forces it open; a server that is its agents' computer stays by invitation", async () => {
  const forced = await server({ ALLOW_SIGNUP: "true" });
  expect(await (await operator(forced)("GET", "/signup")).json()).toMatchObject({ mode: "invite", forcedOpen: true });
  await forced.close();

  const host = await server({ HOST_COMPUTER_TOKEN: "h".repeat(64) });
  await signUp(browser(host), "owner@acme.test");
  const refused = await operator(host)("PUT", "/signup", { mode: "open" });
  expect(refused.status).toBe(409);
  expect(((await refused.json()) as { error: { code: string } }).error.code).toBe("signup.host_computer");
  // Saved as open before the server became its agents' computer: it opens nothing, and isn't shown as open.
  await setSignupMode(host.db, "open");
  expect(await (await operator(host)("GET", "/signup")).json()).toMatchObject({ mode: "invite" });
  expect(await shown(host)).toEqual({ signupOpen: false, signup: "invite" });
  expect((await signUpWith(browser(host), "stranger@acme.test")).status).toBe(403);
});

test("Cloud opens signup and workspace creation without granting membership or skipping confirmation", async () => {
  const t = await server({ MACHINE_PROVISIONING: "external", PUBLIC_URL: CLOUD }, { unconfirmedSignUps: true });
  const owner = cloudBrowser(t);
  await signUp(owner, "owner@acme.test");
  await setSignupMode(t.db, "open");
  await setSignupMode(t.db, "invite");
  const b = cloudBrowser(t);
  expect(await shown(t)).toEqual({ signupOpen: true, signup: "open" });
  expect(await lookUp(b, "new@acme.test")).toMatchObject({ canSignUp: true });
  expect((await signUpWith(b, "new@acme.test")).status).toBe(200);
  expect(await me(b)).toMatchObject({ canCreateWorkspace: true, emailVerified: false });
  const refused = await makeWorkspace(b, "New");
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ error: { code: "org.create_unconfirmed" } });
  expect(await t.db.select().from(schema.organizationMembers)).toEqual([]);
  await b(await confirmationLink(t, "new@acme.test"));
  expect((await makeWorkspace(b, "New")).status).toBe(201);
  // An omitted billing switch must not create a runnable Cloud workspace.
  const [org] = await t.db.select().from(schema.organizations);
  expect(org).toMatchObject({
    standing: "hold",
    standingReason: "payment",
    limitStorageBytes: 0,
    limitUploadBytesPerDay: 0,
    limitPlatformNanoUsd: 0,
    limitConnectorNanoUsd: 0,
  });
  const requests = await operator(t)("GET", "/machine-requests");
  expect(await requests.json()).toMatchObject({ requests: [] });
  expect((await operator(t)("POST", `/orgs/${org?.id}/machines`, {})).status).toBe(403);
  expect(await t.db.select().from(schema.earlyAccessInvitations)).toEqual([]);
  expect((await operator(t)("POST", "/early-access/invitations", { emails: ["new@acme.test"] })).status).toBe(404);
  expect((await operator(t)("PUT", "/signup", { mode: "invite" })).status).toBe(409);
  expect((await b("/api/app/account/invites")).status).toBe(404);
});

for (const app of ["web", "desktop", "phone"] as const) {
  test(`Google signup from ${app} follows server policy and ignores legacy access state`, async () => {
    const t = await server(GOOGLE_ENV);
    await signUp(browser(t), "owner@acme.test");
    const email = "ana@acme.test";
    const closed = new URL((await googleSignIn(t, app, email, { earlyAccess: "a".repeat(43) })).location, CLOUD);
    expect(closed.searchParams.get("error")).toBe("SIGNUP_CLOSED");
    await setSignupMode(t.db, "open");
    const { location } = await googleSignIn(t, app, email);
    expect(location.startsWith(GOOGLE_BACK[app])).toBe(true);
    if (app === "phone") expect(new URL(location).searchParams.get("cookie")).toContain("session_token");
  });
}
