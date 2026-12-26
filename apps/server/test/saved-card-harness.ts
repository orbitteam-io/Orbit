import { schema } from "@cyryx-orbit/db";
import { insertMessage, listUsableVault, releaseVaultKeys, syncSecretMessage } from "@cyryx-orbit/engine";
import { vaultDepsOf } from "../src/routes/app/vault";
import { browser, createTestServer, seedOrg, signUp } from "./harness";

/** One local owner and a synthetic pending request. There is no runner or real secret. */
export async function savedCardFixture() {
  if (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL) throw new Error("This fixture requires PGlite");
  const t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  try {
    const owner = browser(t);
    await signUp(owner, "owner@example.test");
    const lang = await owner("/api/app/me", { method: "PATCH", json: { locale: "pt-BR", auto: false } });
    if (lang.status !== 204) throw new Error("Portuguese fixture locale was not saved");
    const me = (await (await owner("/api/app/me")).json()) as { user: { id: string } };
    const { orgId, channelId, agentId, credentialId } = await seedOrg(owner);
    const base = `/api/app/organizations/${orgId}`;
    const setup = await owner(`${base}/onboarding`, { method: "PATCH", json: { finished: true } });
    if (!setup.ok) throw new Error("Onboarding fixture failed");
    const alternate = await owner(`${base}/agents`, {
      json: { name: "Alya", handle: "alya", model: "claude-sonnet-5-5", credentialId, monthlyBudgetUsd: 50 },
    });
    if (!alternate.ok) throw new Error("Missing alternate agent");
    const otherId = ((await alternate.json()) as { id: string }).id;
    await t.drain();
    const value = "synthetic-" + crypto.randomUUID();
    const keyName = "ORDER_TEST_KEY";
    const item = await owner(`${base}/vault/items`, {
      json: {
        kind: "key",
        scope: "personal",
        title: "QA pedidos",
        keyName,
        secret: value,
        access: { everyone: false, userIds: [], roleIds: [], allAgents: false, agentIds: [] },
      },
    });
    if (item.status !== 201) throw new Error("Personal item fixture failed");
    const itemId = ((await item.json()) as { id: string }).id;
    const messages = `${base}/channels/${channelId}/messages`;
    const human = await owner(messages, { json: { body: "Pedido 402." } });
    if (!human.ok) throw new Error("Message fixture failed");
    const trigger = ((await human.json()) as { id: string }).id;
    const [row] = await t.db
      .insert(schema.agentRuns)
      .values({
        orgId,
        agentId,
        channelId,
        threadRootId: trigger,
        triggerMessageId: trigger,
        trigger: "router",
        hop: 1,
        status: "waiting_input",
      })
      .returning();
    if (!row) throw new Error("Run fixture failed");
    const run = { orgId, agentId, runId: row.id };
    const id = crypto.randomUUID();
    const message = await insertMessage(t.db, {
      orgId,
      channelId,
      author: { type: "agent", agentId, runId: row.id, hop: 1 },
      body: "Pedido de segredo: " + keyName,
      meta: { secretRequestId: id },
    });
    const [request] = await t.db
      .insert(schema.secretRequests)
      .values({
        ...run,
        channelId,
        id,
        messageId: message.id,
        toolUseId: "saved-card",
        requestedForUserId: me.user.id,
        name: keyName,
        purpose: "Verificar o pedido 402.",
        targetKind: "env",
        publicKey: "fixture-only",
        status: "pending",
        expiresAt: new Date(Date.now() + 900_000),
      })
      .returning();
    if (!request) throw new Error("Request fixture failed");
    await syncSecretMessage(t.db, request);
    const deps = vaultDepsOf(t.services);
    return {
      orgId,
      channelId,
      agentId,
      otherId,
      itemId,
      id,
      messageId: message.id,
      fetch: async (path: string, init: RequestInit) => {
        if (!path.startsWith("/api/")) throw new Error("Only local API calls are allowed");
        const response = await owner(path, {
          method: init.method,
          headers: Object.fromEntries(new Headers(init.headers)),
          body: init.body,
        });
        if (path.includes("/secret-requests/") && (await response.clone().text()).includes(value)) {
          throw new Error("A secret request returned the private value");
        }
        return response;
      },
      clean: (text: string) => !text.includes(value),
      authority: async () => {
        const items = await listUsableVault(deps, run, { kind: "key" });
        const visible = items.some((candidate) => candidate.id === itemId);
        try {
          const keys = await releaseVaultKeys(deps, run, [keyName]);
          const exact = keys.length === 1 && keys[0]?.itemId === itemId && keys[0]?.value === value;
          return { visible, result: exact ? "exact" : "unexpected" };
        } catch (error) {
          if (!(error instanceof Error) || error.name !== "VaultRefusal") throw error;
          return { visible, result: (error as Error & { code: string }).code };
        }
      },
      history: async () => {
        const [audit, chat] = await Promise.all([owner(`${base}/audit?kind=change`), owner(messages)]);
        if (!audit.ok || !chat.ok) throw new Error("Missing audit or chat history");
        const events = await audit.text();
        const transcript = await chat.text();
        return {
          audit: events.includes("vault") && events.includes(id) && !events.includes(value),
          card: transcript.includes(id) && transcript.includes(message.id) && !transcript.includes(value),
        };
      },
      close: t.close,
    };
  } catch (error) {
    await t.close();
    throw error;
  }
}
