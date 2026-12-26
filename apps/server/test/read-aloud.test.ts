import { afterEach, expect, test } from "bun:test";
import { createReadAloudVoice, type ReadAloudVoice } from "@cyryx-orbit/adapters";
import { createHttpApi } from "@cyryx-orbit/client/api/http-client";
import { schema } from "@cyryx-orbit/db";
import { speakable } from "@cyryx-orbit/engine";
import { browser, createTestServer, ORIGIN, seedOrg, signUp, type TestServer } from "./harness";

/** An agent's reply read aloud (ADR 0273): for who reads the conversation, its words without Markdown's marks. */

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

test("Orbi voice preview is temporary and the saved choice survives a new request for its language", async () => {
  const { voice, heard } = fakeVoice();
  const { server, owner, agentId, orgId, say } = await start(voice);
  const root = "/api/app/organizations/" + orgId;
  const url = root + "/agents/" + agentId + "/voice-settings";
  const play = root + "/messages/" + (await say("Olá")) + "/audio?language=pt-BR";
  expect((await browser(server)(url)).status).toBe(401);
  const outsider = browser(server);
  await signUp(outsider, "outsider@example.test");
  expect([403, 404]).toContain((await outsider(url)).status);
  expect([403, 404]).toContain((await outsider(url + "/sample?language=pt-BR&speaker=pm_alex")).status);
  expect([403, 404]).toContain(
    (await outsider(url, { method: "PUT", json: { language: "pt-BR", speaker: "pm_alex" } })).status,
  );
  expect(heard).toHaveLength(0);
  expect(await server.db.select().from(schema.orbiVoices)).toHaveLength(0);
  expect((await owner(url + "/sample?language=pt-BR&speaker=pm_alex")).status).toBe(200);
  expect(heard.at(-1)).toMatchObject({ language: "pt-BR", speaker: "pm_alex", text: "Olá, estou aqui para ajudar." });
  await owner(play);
  expect(heard.at(-1)).toEqual({ language: "pt-BR", text: "Olá" });
  expect((await owner(url, { method: "PUT", json: { language: "en", speaker: "pm_alex" } })).status).toBe(400);
  expect((await owner(url, { method: "PUT", json: { language: "pt-BR", speaker: "pm_alex" } })).status).toBe(200);
  expect(await server.db.select().from(schema.orbiVoices)).toMatchObject([{ orgId, agentId, speaker: "pm_alex" }]);
  await expect(server.db.update(schema.orbiVoices).set({ orgId: crypto.randomUUID() }).execute()).rejects.toThrow();
  expect(await (await owner(url)).json()).toContainEqual(
    expect.objectContaining({ language: "pt-BR", selected: "pm_alex" }),
  );
  await owner(play);
  expect(heard.at(-1)).toMatchObject({ speaker: "pm_alex", text: "Olá" });
});

test("a fresh HTTP client reads the chosen speaker and the adapter sends it only for that language", async () => {
  const requests: { voice: string; lang_code: string }[] = [];
  const voice = createReadAloudVoice({
    baseUrl: ORIGIN,
    fetch: (async (_input: string, init: RequestInit) => {
      requests.push(JSON.parse(String(init.body)));
      return new Response(new Uint8Array([1, 2, 3]));
    }) as unknown as typeof fetch,
  });
  const { owner, agentId, orgId, say } = await start(voice);
  const connect = () =>
    createHttpApi({
      baseUrl: ORIGIN,
      fetch: (input, init) => {
        const url = new URL(input);
        expect(url.origin).toBe(ORIGIN);
        return owner(url.pathname + url.search, {
          method: init.method,
          headers: Object.fromEntries(new Headers(init.headers)),
          body: init.body,
        });
      },
    }).agents;
  const first = connect();
  const sample = new URL(first.sampleVoice(orgId, agentId, "pt-BR", "pm_alex"));
  expect(sample.origin).toBe(ORIGIN);
  const response = await owner(sample.pathname + sample.search);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect((await first.voices(orgId, agentId)).find((v) => v.language === "pt-BR")?.selected).toBe("pf_dora");
  expect(await first.saveVoice(orgId, agentId, "pt-BR", "pm_alex")).toEqual({ speaker: "pm_alex" });
  const second = connect();
  expect((await second.voices(orgId, agentId)).find((v) => v.language === "pt-BR")?.selected).toBe("pm_alex");
  const audio = `/api/app/organizations/${orgId}/messages/${await say("Olá")}/audio?language=`;
  expect((await owner(audio + "pt-BR")).status).toBe(200);
  expect((await owner(audio + "en")).status).toBe(200);
  expect(requests.map((r) => [r.voice, r.lang_code])).toEqual([
    ["pm_alex", "p"],
    ["pm_alex", "p"],
    ["af_heart", "a"],
  ]);
});

function fakeVoice() {
  const heard: { text: string; language: string }[] = [];
  const voice: ReadAloudVoice = {
    model: "kokoro",
    speaks: (language) => ["en", "pt"].includes(language.split("-")[0] ?? ""),
    async speak(input) {
      heard.push(input);
      return new Uint8Array([0xff, 0xfb, 0x90, 0x00]);
    },
  };
  return { voice, heard };
}

async function start(readAloud: ReadAloudVoice | null) {
  const server = await createTestServer({ env: { ALLOW_SIGNUP: "true" }, readAloud });
  t = server;
  const owner = browser(server);
  await signUp(owner, "owner@example.com");
  const seeded = await seedOrg(owner);
  const say = async (body: string, over: Partial<typeof schema.messages.$inferInsert> = {}) => {
    const [m] = await server.db
      .insert(schema.messages)
      .values({
        orgId: seeded.orgId,
        channelId: seeded.channelId,
        authorType: "agent",
        authorAgentId: seeded.agentId,
        body,
        ...over,
      })
      .returning({ id: schema.messages.id });
    return m?.id ?? "";
  };
  return { server, owner, ...seeded, say };
}

test("Listen reads an agent's words as MP3, in the voice for the app's language; the apps learn which languages", async () => {
  const { voice, heard } = fakeVoice();
  const { owner, orgId, say } = await start(voice);
  const config = (await (await owner("/api/app/auth-config")).json()) as { readAloud: string[] };
  expect(config.readAloud).toEqual(["en", "pt-BR"]);
  const id = await say(
    "## Done\n\nThe **deploy** went out. See [the log](https://example.com/log).\n\n```sh\nrm -rf x\n```",
  );
  const res = await owner(`/api/app/organizations/${orgId}/messages/${id}/audio?language=pt-BR`);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("audio/mpeg");
  expect(new Uint8Array(await res.arrayBuffer()).length).toBe(4);
  expect(heard).toEqual([{ text: "Done\nThe deploy went out. See the log.", language: "pt-BR" }]);
});

test("refused: a person's message, a language with no voice, someone outside the conversation, and when it's off", async () => {
  const { voice } = fakeVoice();
  const { server, owner, orgId, say } = await start(voice);
  const person = await say("hello", { authorType: "person", authorAgentId: null });
  expect((await owner(`/api/app/organizations/${orgId}/messages/${person}/audio?language=en`)).status).toBe(400);
  const reply = await say("Hello there.");
  expect((await owner(`/api/app/organizations/${orgId}/messages/${reply}/audio?language=ko`)).status).toBe(400);
  const stranger = browser(server);
  await signUp(stranger, "stranger@example.com");
  expect([403, 404]).toContain(
    (await stranger(`/api/app/organizations/${orgId}/messages/${reply}/audio?language=en`)).status,
  );
  await server.close();
  t = undefined;

  const off = await start(null);
  const id = await off.say("Hello.");
  const res = await off.owner(`/api/app/organizations/${off.orgId}/messages/${id}/audio?language=en`);
  expect(res.status).toBe(404);
  const config = (await (await off.owner("/api/app/auth-config")).json()) as { readAloud: string[] };
  expect(config.readAloud).toEqual([]);
});

test("Kokoro gets the voice for the language and its letter; OpenAI's voice speaks them all; a failure carries no key", async () => {
  const sent: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  const fetchOk = (async (url: string, init: RequestInit) => {
    sent.push({
      url,
      auth: new Headers(init.headers).get("authorization"),
      body: JSON.parse(String(init.body)) as Record<string, unknown>,
    });
    return new Response(new Uint8Array([1, 2]), { status: 200 });
  }) as unknown as typeof fetch;
  const kokoro = createReadAloudVoice({ baseUrl: "http://kokoro:8880/v1/", fetch: fetchOk });
  expect(kokoro.speaks("pt-BR")).toBe(true);
  expect(kokoro.speaks("de")).toBe(false);
  await kokoro.speak({ text: "Olá", language: "pt-BR" });
  expect(sent[0]).toEqual({
    url: "http://kokoro:8880/v1/audio/speech",
    auth: null,
    body: { model: "kokoro", input: "Olá", voice: "pf_dora", response_format: "mp3", lang_code: "p" },
  });
  const openai = createReadAloudVoice({
    baseUrl: "https://api.openai.com/v1",
    apiKey: "sk-test-read-aloud",
    model: "gpt-4o-mini-tts",
    fetch: fetchOk,
  });
  expect(openai.speaks("de")).toBe(true);
  await openai.speak({ text: "Hallo", language: "de" });
  expect(sent[1]?.auth).toBe("Bearer sk-test-read-aloud");
  expect(sent[1]?.body).toEqual({ model: "gpt-4o-mini-tts", input: "Hallo", voice: "alloy", response_format: "mp3" });

  const failing = createReadAloudVoice({
    baseUrl: "https://api.openai.com/v1",
    apiKey: "sk-test-read-aloud",
    fetch: (async () => new Response("nope", { status: 401 })) as unknown as typeof fetch,
  });
  const error = await failing.speak({ text: "x", language: "en" }).catch((e: Error) => e);
  expect(String(error)).not.toContain("sk-test");
});

test("Markdown as it is heard", () => {
  expect(speakable("- one\n- two\n\n> quoted `code`\n\n| a | b |\n|---|---|\n| 1 | 2 |")).toBe(
    "one\ntwo\nquoted code\na, b\n1, 2",
  );
  expect(speakable("x".repeat(5000)).length).toBe(4000);
});
