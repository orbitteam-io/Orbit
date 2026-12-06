import { afterEach, describe, expect, test } from "bun:test";
import { customModelId } from "@cyryx-orbit/providers";
import {
  agentAiState,
  createAgent,
  createCredential,
  type EndpointModel,
  endpointPricesFromUsd,
  updateAgent,
} from "../src";
import { modelForChange, modelForNewAgent } from "../src/model-choice";
import { type Fixture, setup } from "./fixtures";

/**
 * Which model an agent is left on when a key to an endpoint comes into it (ADR 0146): the endpoint has no catalog tiers,
 * so Automatic there becomes one of its own models, and a model picked by hand stays as picked.
 */

let f: Fixture;
afterEach(() => f?.close());

const LISTED: EndpointModel[] = [{ id: "llama-4", prices: endpointPricesFromUsd({ input: 1, output: 2 }) }];

/** An endpoint key at a public address, listing `models`. */
function gateway(fx: Fixture, models: EndpointModel[] = LISTED) {
  return createCredential(
    fx.db,
    fx.keyWrapper,
    fx.owner.id,
    fx.org.id,
    {
      provider: "custom",
      label: "Nebula gateway",
      apiKey: "nebula-key-7654321",
      endpoint: { style: "openai", baseURL: "https://gw.example/v1/chat/completions/", models },
    },
    { net: { allowPrivate: false, resolveHost: async () => ["93.184.216.34"] } },
  );
}

const change = (patch: Parameters<typeof updateAgent>[4]) => updateAgent(f.db, f.owner.id, f.org.id, f.agent.id, patch);

describe("an agent meeting an endpoint key", () => {
  test("on Automatic, the key alone moves it to the endpoint's model; a model picked by hand is never replaced", async () => {
    f = await setup();
    const key = await gateway(f, [{ id: "first" }, { id: "chosen" }]);
    const first = customModelId(key.id, "first");
    const chosen = customModelId(key.id, "chosen");

    await change({ model: "auto" });
    expect((await change({ credentialId: key.id })).model).toBe(first);

    expect((await change({ model: chosen })).model).toBe(chosen);
    // Connecting the same key again keeps the hand-picked model.
    expect((await change({ credentialId: key.id })).model).toBe(chosen);
    // Asking for Automatic again on that key lands on the endpoint's model, never on a tier it doesn't have.
    expect((await change({ model: "auto" })).model).toBe(first);
  });

  test("a new agent made on the key starts on the endpoint's model; on a catalog key Automatic stays", async () => {
    f = await setup();
    const key = await gateway(f);
    const made = await createAgent(
      f.db,
      f.owner.id,
      f.org.id,
      { name: "Vega", handle: "vega-endpoint", credentialId: key.id },
      { model: "auto" },
    );
    expect(made.model).toBe(customModelId(key.id, "llama-4"));
    expect((await change({ model: "auto" })).model).toBe("auto");
  });

  test("Automatic and the key sent together: the agent is ready and its turns go to that endpoint", async () => {
    f = await setup();
    const key = await gateway(f);
    const agent = await change({ model: "auto", credentialId: key.id });
    expect(agent.model).toBe(customModelId(key.id, "llama-4"));
    expect(await agentAiState({ db: f.db, gateway: f.gateway }, agent)).toMatchObject({ state: "ready" });

    await f.gateway.stream({
      orgId: f.org.id,
      agentId: agent.id,
      system: "s",
      messages: [{ role: "user", content: "ping" }],
      maxTokens: 64,
      onDelta() {},
    });
    const call = f.provider.calls.at(-1);
    expect(call?.request.model).toBe(agent.model);
    expect(call?.endpoint).toEqual({ style: "openai", baseURL: "https://gw.example/v1" });
  });
});

describe("the rules on their own", () => {
  test("a name the endpoint lists becomes its full id; one it doesn't list is left alone", async () => {
    f = await setup();
    const key = await gateway(f);
    expect(await modelForNewAgent(f.db, f.org.id, "llama-4", key.id)).toBe(customModelId(key.id, "llama-4"));
    expect(await modelForNewAgent(f.db, f.org.id, "mistral-9", key.id)).toBe("mistral-9");
    expect(await modelForNewAgent(f.db, f.org.id, "auto", null)).toBe("auto");
  });

  test("a change returns only what it alters", async () => {
    f = await setup();
    const key = await gateway(f);
    const current = { model: "auto", credentialId: null };
    expect(await modelForChange(f.db, f.org.id, current, { model: "auto" })).toEqual({});
    expect(await modelForChange(f.db, f.org.id, current, { credentialId: key.id })).toEqual({
      model: customModelId(key.id, "llama-4"),
    });
  });
});
