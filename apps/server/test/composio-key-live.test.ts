import { expect, test } from "bun:test";
import { loadConfig } from "@cyryx-orbit/config";
import type { Database } from "@cyryx-orbit/db";
import { composioConnectorsOf, withComposio, withLiveComposio } from "@cyryx-orbit/engine";
import { mailAdapters } from "../src/start";

/**
 * Composio's key saved in Settings (ADR 0271 addendum): the mail adapters' client follows it at every read, so what was
 * built once at boot (connector deps, the catalog) offers Composio's services from the next call, with no restart.
 */

const config = (env: Record<string, string> = {}) =>
  loadConfig({ DATABASE_URL: "postgres://u:p@localhost:5432/db", ORBIT_SECRET: "x".repeat(48), ...env });
const noDb = {} as Database;
const noCap = async () => {};

test("without a key there is no client; a key saved later is read at the next call, and its removal too", () => {
  const mail = mailAdapters(config(), noDb, noCap);
  const deps = withLiveComposio({ db: noDb }, mail);
  expect(mail.composio).toBeNull();
  expect(deps.composio).toBeNull();

  let saved: { apiKey: string; webhookSecret?: string } | null = null;
  mail.useComposioKey(() => saved);
  expect(mail.composio).toBeNull();
  saved = { apiKey: "ak_saved_in_settings" };
  const first = mail.composio;
  expect(first).not.toBeNull();
  expect(deps.composio).not.toBeNull();
  expect(composioConnectorsOf(mail)?.client).toBe(first?.client as NonNullable<typeof first>["client"]);
  // The same key keeps the same client (its auth configs found once); a new key makes a new one.
  expect(mail.composio?.client).toBe(first?.client as NonNullable<typeof first>["client"]);
  saved = { apiKey: "ak_replaced", webhookSecret: "whsec_x" };
  expect(mail.composio?.client).not.toBe(first?.client as NonNullable<typeof first>["client"]);
  saved = null;
  expect(deps.composio).toBeNull();
});

test("the environment's key wins over one saved in Settings", () => {
  const mail = mailAdapters(config({ COMPOSIO_API_KEY: "ak_env" }), noDb, noCap);
  const fromEnv = mail.composio?.client;
  expect(fromEnv).toBeDefined();
  mail.useComposioKey(() => ({ apiKey: "ak_saved" }));
  expect(mail.composio?.client).toBe(fromEnv as NonNullable<typeof fromEnv>);
});

test("a spread copies the moment's value, so a dependency kept by a factory is made live on the object it keeps", () => {
  const mail = mailAdapters(config(), noDb, noCap);
  let key: { apiKey: string } | null = null;
  mail.useComposioKey(() => key);
  const copied = { ...withLiveComposio({ db: noDb }, mail) };
  const live = withLiveComposio({ ...copied }, mail);
  key = { apiKey: "ak_later" };
  expect(copied.composio).toBeNull();
  expect(live.composio).not.toBeNull();
});

test("a Composio connection made before the key fails as off; after it, it reaches Composio", async () => {
  const mail = mailAdapters(config(), noDb, noCap);
  let key: { apiKey: string } | null = null;
  mail.useComposioKey(() => key);
  const connect = withComposio(
    async () => {
      throw new Error("not Composio");
    },
    () => composioConnectorsOf(mail),
  );
  const connection = {
    serverUrl: "https://backend.composio.dev/api/v3.1/toolkits/instagram",
    orgId: null,
    composioAccountId: null,
  } as unknown as Parameters<typeof connect>[0];
  await expect(connect(connection, {})).rejects.toThrow();
  key = { apiKey: "ak_later" };
  // Now past the key check: this connection has no workspace or account, which is the next refusal.
  await expect(connect(connection, {})).rejects.toThrow("Not connected through Composio");
});
