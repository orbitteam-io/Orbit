import { afterEach, expect, test } from "bun:test";
import {
  customModelId,
  enableOpenRouterModels,
  parseOpenRouterModels,
  setOpenRouterModels,
} from "@cyryx-orbit/providers";
import fixture from "../../../packages/providers/test/fixtures/openrouter-models.json";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
afterEach(async () => {
  enableOpenRouterModels(null);
  setOpenRouterModels({}, 0);
  await t.close();
});

async function workspace(providers: string) {
  t = await createTestServer({
    env: { ORBIT_MODEL_PROVIDERS: providers },
    http: (async () => Response.json({ data: { is_management_key: false } })) as unknown as typeof fetch,
    resolveHost: async () => ["93.184.216.34"],
  });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { agentId, orgId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  return { owner, api, agentId };
}

async function denied(response: Response) {
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ error: { code: "provider.blocked" } });
}

test("both pickers omit blocked providers, including cached models, without refreshing OpenRouter", async () => {
  const { owner, api, agentId } = await workspace("anthropic,embedding:openai");
  let reads = 0;
  enableOpenRouterModels((async () => {
    reads++;
    return Response.json(fixture);
  }) as unknown as typeof fetch);
  const created = await api("/credentials", {
    json: { provider: "openrouter", label: "OpenRouter", apiKey: "or-test-good-1234" },
  });
  expect(created.status).toBe(201);
  const key = (await created.json()) as { id: string };
  setOpenRouterModels(parseOpenRouterModels(fixture), 1);
  type Catalog = { models: { provider: string }[]; providers?: { id: string }[] };
  const mine = (await (await api("/models")).json()) as Catalog;
  const all = (await (await owner("/api/app/models")).json()) as Catalog;
  expect(mine.providers?.map((p) => p.id)).toEqual(["anthropic"]);
  for (const catalog of [mine, all]) {
    expect(catalog.models.length).toBeGreaterThan(0);
    expect(catalog.models.every((m) => m.provider === "anthropic")).toBe(true);
  }
  const edit = (json: object) => api(`/agents/${agentId}`, { method: "PATCH", json });
  await denied(await api("/agents", { json: { name: "Blocked", handle: "blocked", model: "gpt-6-sol" } }));
  await denied(await edit({ model: "z-ai/glm-5.3" }));
  await denied(await edit({ model: "auto", credentialId: key.id }));
  await denied(await edit({ backupModel: "gpt-6-sol" }));
  await denied(
    await api("/agent-setup", {
      json: { setup: { brain: "model", model: "gpt-6-sol" }, agentIds: [agentId] },
    }),
  );
  const settings = (json: object) => api("/settings", { method: "PATCH", json });
  await denied(await settings({ autoModels: { openrouter: { small: "z-ai/glm-5.3" } } }));
  await denied(await settings({ routerModel: "gpt-6-sol" }));
  await denied(await settings({ summaryModel: "gpt-6-sol" }));
  expect((await settings({ autoModels: { openrouter: { small: null } } })).status).toBe(200);
  expect((await edit({ model: "auto", backupModel: null })).status).toBe(200);
  expect(reads).toBe(0);
});

test("an allowed custom endpoint resolves its own model name even when the name contains a slash", async () => {
  const { owner, api, agentId } = await workspace("anthropic,custom");
  const model = "vendor/llama-4";
  const response = await api("/credentials", {
    json: {
      provider: "custom",
      label: "Test",
      apiKey: "",
      endpoint: { style: "openai", baseURL: "https://gw.example/v1", models: [{ id: model }] },
    },
  });
  expect(response.status).toBe(201);
  const key = (await response.json()) as { id: string };
  const id = customModelId(key.id, model);
  for (const result of [await owner("/api/app/models"), await api("/models")]) {
    const { models } = (await result.json()) as { models: { id: string; provider: string }[] };
    expect(models.some((m) => m.id === id && m.provider === "custom")).toBe(true);
  }
  const edit = await api(`/agents/${agentId}`, { method: "PATCH", json: { model, credentialId: key.id } });
  expect(edit.status).toBe(200);
  expect(await edit.json()).toMatchObject({ model: id });
});

test("an explicit deny-all policy leaves no API models or provider defaults to select", async () => {
  t = await createTestServer({ env: { ORBIT_MODEL_PROVIDERS: "none" } });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const created = await owner("/api/app/organizations", { json: { name: "Policy test" } });
  const { organization } = (await created.json()) as { organization: { id: string } };
  const path = `/api/app/organizations/${organization.id}`;
  expect(await (await owner("/api/app/models")).json()).toMatchObject({ models: [] });
  expect(await (await owner(`${path}/models`)).json()).toEqual({ models: [], providers: [] });
  await denied(
    await owner(`${path}/agents`, { json: { name: "Denied", handle: "denied", model: "claude-sonnet-5-5" } }),
  );
});
