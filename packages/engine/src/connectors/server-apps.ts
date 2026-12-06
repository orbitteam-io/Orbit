import type { KeyWrapper } from "@cyryx-orbit/adapters";
import { type Database, type Executor, eq, schema } from "@cyryx-orbit/db";
import { type AuditEntry, auditEveryOrg } from "../audit";
import { openSecret, sealSecret } from "../crypto";
import { ConflictError, ValidationError } from "../errors";
import { MCP_PRESETS } from "./presets";

const { instanceSecrets } = schema;

/**
 * This server's own apps at the services people sign in to (ADR 0271): the OAuth client a vendor gives whoever runs
 * the server (X, TikTok, Threads, Meta Ads, GitHub, GitLab, Bitbucket, Linear, Sentry). Each comes from its
 * `CONNECTOR_*` variables, else from what the installation's pinned owner saved in Settings, kept like the Gyro key
 * (ADR 0073): sealed, never returned, the client id's last 4 shown. Read on every call, so a saved app works without
 * a restart, and on another replica within a minute.
 */
export interface ServerApp {
  clientId: string;
  clientSecret: string;
  /** Meta Ads only: its Login for Business configuration. */
  configId?: string;
}

/** The services whose sign-in takes an app of this server's, in the order Settings lists them. */
export const SERVER_APP_IDS = [
  "x",
  "tiktok",
  "threads",
  "meta-ads",
  "github",
  "gitlab",
  "bitbucket",
  "linear",
  "sentry",
  // Not a sign-in of its own: the project key of Composio, which signs a workspace in to Instagram, WhatsApp, Gmail
  // and the other services it carries (ADR 0107). Its "client id" is the project's API key, its "secret" the webhook
  // subscription's signing secret, which may stay empty (ADR 0271 addendum).
  "composio",
] as const;
export type ServerAppId = (typeof SERVER_APP_IDS)[number];

export const isServerAppId = (id: string): id is ServerAppId => (SERVER_APP_IDS as readonly string[]).includes(id);

/**
 * What an agent tells a person when one of these services has no app on this server yet: where its owner turns it
 * on, never only that it is unavailable. Null for a service that takes no app of the server's. Named by its id or by
 * the catalog's label ("Meta Ads").
 */
export function turnOnAdvice(service: string): string | null {
  const id = service.trim().toLowerCase().replace(/\s+/g, "-");
  const preset = MCP_PRESETS.find(
    (p) => p.composio && (p.id === id || p.label.toLowerCase() === service.trim().toLowerCase()),
  );
  if (preset) {
    return `Not turned on for this server yet: ${preset.label} connects through Composio, which the server's owner turns on once for every service it carries, with no file to edit and no restart, in Settings › Connectors and MCPs › Sign-ins this server offers › Composio › Turn on (in Portuguese, Configurações › Conectores e MCPs › Logins que este servidor oferece › Composio › Ligar). The guide there opens Composio's own page for the project's API key. Once it is on, connecting ${preset.label} is one click.`;
  }
  if (!isServerAppId(id) || id === "composio") return null;
  return `Not turned on for this server yet: the server's owner does it in a minute, with no file to edit and no restart, in Settings › Connectors and MCPs › Sign-ins this server offers › ${service} › Turn on (in Portuguese, Configurações › Conectores e MCPs › Logins que este servidor oferece › ${service} › Ligar). The guide there opens ${service}'s own page to create the app and takes the two values it gives. Once it is on, connecting ${service} is one click.`;
}

export interface ServerAppView {
  id: ServerAppId;
  /** `env`: the server's variables, read-only here. `settings`: saved here. Null: none. */
  source: "env" | "settings" | null;
  /** The client id's last 4 characters. */
  hint: string | null;
}

export interface ServerApps {
  /** Resolves once the saved apps were read, so `current()` is right from the first request. */
  ready(): Promise<void>;
  /** The apps for a call now, the environment's first. Synchronous: a row read a minute ago is read again behind it. */
  current(): Partial<Record<string, ServerApp>>;
  /** False once the saved row exists and doesn't open on this server (another `ORBIT_SECRET`). */
  view(): Promise<{ apps: ServerAppView[]; readable: boolean }>;
  save(id: ServerAppId, app: ServerApp, userId: string): Promise<ServerAppView[]>;
  remove(id: ServerAppId, userId: string): Promise<ServerAppView[]>;
}

const NAME = "connector_apps";
const AAD = `instance-secret|${NAME}`;
const REREAD_MS = 60_000;
// Printable ASCII without spaces, as every vendor's ids and secrets are: a pasted curly quote or a line break is none.
const SHAPE = /^[\x21-\x7E]{1,500}$/;
/** Composio's webhook secret is optional: without it only its webhooks are refused (ADR 0107). */
const secretOptional = (id: ServerAppId) => id === "composio";

type Saved = Partial<Record<ServerAppId, ServerApp>>;

function parseSaved(json: string): Saved {
  const out: Saved = {};
  const v = JSON.parse(json) as Record<string, Partial<ServerApp> | undefined>;
  for (const id of SERVER_APP_IDS) {
    const app = v?.[id];
    if (app && typeof app.clientId === "string" && typeof app.clientSecret === "string") {
      out[id] = {
        clientId: app.clientId,
        clientSecret: app.clientSecret,
        ...(typeof app.configId === "string" ? { configId: app.configId } : {}),
      };
    }
  }
  return out;
}

const envError = (id: string) =>
  new ConflictError(`This server's ${id} app is set in its environment (CONNECTOR_*).`, "connector_app_env");
const invalidError = () =>
  new ValidationError("A client id and a secret have no spaces or line breaks.", "connector_app_invalid");

/** Deletes every saved app, with a row in each organization's log. Processes drop them at their next read. */
export async function deleteServerApps(tx: Executor, actor: AuditEntry["actor"]) {
  const [gone] = await tx
    .delete(instanceSecrets)
    .where(eq(instanceSecrets.name, NAME))
    .returning({ ids: instanceSecrets.keyHint });
  if (gone) await auditEveryOrg(tx, NAME, actor, "connector_app.removed", { connectors: gone.ids });
}

export function createServerApps(deps: {
  db: Database;
  keyWrapper: KeyWrapper;
  keyWrappers: KeyWrapper[];
  /** `connectorOAuthApps(config)`: an app in the environment wins over a saved one. */
  env: Partial<Record<string, ServerApp>>;
  now?: () => number;
}): ServerApps {
  const now = deps.now ?? Date.now;
  const env = deps.env;
  /** The saved row as last read; `apps` is null when it doesn't open. */
  let saved: { apps: Saved | null; at: number } | null = null;
  let readAt = Number.NEGATIVE_INFINITY;
  let reading: Promise<void> | null = null;
  /** Saves and removals made here: a read that began before one of them is older than what it changed. */
  let changes = 0;

  async function read() {
    const before = changes;
    const [row] = await deps.db.select().from(instanceSecrets).where(eq(instanceSecrets.name, NAME));
    const at = row ? row.updatedAt.getTime() : null;
    let opened: Saved | null | undefined;
    if (row && saved?.at !== at) {
      opened = await openSecret(deps.keyWrappers, row, AAD)
        .then(parseSaved)
        .catch(() => null);
    }
    if (before !== changes) return;
    readAt = now();
    if (!row || at === null) saved = null;
    else if (opened !== undefined) saved = { apps: opened, at };
  }
  const refresh = () => {
    if (now() - readAt < REREAD_MS) return Promise.resolve();
    reading ??= read().finally(() => {
      reading = null;
    });
    return reading;
  };
  const initial = refresh();
  // Awaited by `ready()`; nobody else has to.
  initial.catch(() => {});

  const views = (): ServerAppView[] =>
    SERVER_APP_IDS.map((id) => {
      const fromEnv = env[id];
      if (fromEnv) return { id, source: "env", hint: fromEnv.clientId.slice(-4) };
      const kept = saved?.apps?.[id];
      return kept ? { id, source: "settings", hint: kept.clientId.slice(-4) } : { id, source: null, hint: null };
    });

  /** Writes the whole map (one sealed row), or deletes the row once it is empty. */
  async function write(next: Saved, userId: string, action: string, id: ServerAppId) {
    const ids = SERVER_APP_IDS.filter((k) => next[k]);
    const at = new Date();
    await deps.db.transaction(async (tx) => {
      if (ids.length === 0) await tx.delete(instanceSecrets).where(eq(instanceSecrets.name, NAME));
      else {
        const values = {
          ...(await sealSecret(deps.keyWrapper, JSON.stringify(next), AAD)),
          keyHint: ids.join(","),
          updatedBy: userId,
          updatedAt: at,
        };
        await tx
          .insert(instanceSecrets)
          .values({ name: NAME, ...values })
          .onConflictDoUpdate({ target: instanceSecrets.name, set: values });
      }
      await auditEveryOrg(tx, NAME, { type: "person", id: userId }, action, { connector: id });
    });
    saved = ids.length === 0 ? null : { apps: next, at: at.getTime() };
    readAt = now();
    changes++;
  }

  /** The row as it is now, read fresh before a write so two owners' tabs don't undo each other; refused if unreadable. */
  async function fresh(): Promise<Saved> {
    readAt = Number.NEGATIVE_INFINITY;
    await refresh();
    if (saved && !saved.apps) {
      throw new ConflictError("The saved apps don't open on this server.", "connector_app_unreadable");
    }
    return { ...(saved?.apps ?? {}) };
  }

  return {
    ready: () => initial,
    current() {
      // Behind the call: what another server saved or removed shows at a later one.
      refresh().catch(() => {});
      const out: Partial<Record<string, ServerApp>> = {};
      for (const id of SERVER_APP_IDS) {
        const app = env[id] ?? saved?.apps?.[id];
        if (app) out[id] = app;
      }
      return out;
    },
    async view() {
      await refresh();
      return { apps: views(), readable: !saved || saved.apps !== null };
    },
    async save(id, app, userId) {
      if (env[id]) throw envError(id);
      const clean: ServerApp = {
        clientId: app.clientId.trim(),
        clientSecret: app.clientSecret.trim(),
        ...(app.configId?.trim() ? { configId: app.configId.trim() } : {}),
      };
      const shaped =
        SHAPE.test(clean.clientId) &&
        (SHAPE.test(clean.clientSecret) || (secretOptional(id) && clean.clientSecret === "")) &&
        (!clean.configId || SHAPE.test(clean.configId));
      // Meta Ads signs in only through its configuration: without one there is no app to save.
      if (!shaped || (id === "meta-ads" && !clean.configId)) throw invalidError();
      const next = await fresh();
      next[id] = clean;
      await write(next, userId, "connector_app.saved", id);
      return views();
    },
    async remove(id, userId) {
      if (env[id]) throw envError(id);
      const next = await fresh();
      if (next[id]) {
        delete next[id];
        await write(next, userId, "connector_app.removed", id);
      }
      return views();
    },
  };
}

/**
 * The record every connector dependency reads its app from (`oauthApps`), alive: each id answers from the
 * environment, else from what Settings holds now, so a route built once offers a connector the moment its app is
 * saved. Without a store it is the environment's own record.
 */
export function liveOAuthApps(
  env: Record<string, ServerApp | undefined>,
  store?: Pick<ServerApps, "current"> | null,
): Record<string, ServerApp | undefined> {
  if (!store) return env;
  const live: Record<string, ServerApp | undefined> = {};
  for (const id of new Set([...Object.keys(env), ...SERVER_APP_IDS])) {
    Object.defineProperty(live, id, { enumerable: true, get: () => env[id] ?? store.current()[id] });
  }
  return live;
}
