import { expect, test } from "bun:test";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp } from "./harness";

test("call speech uses only the internal services, for the active caller and without posting a voice message", async () => {
  const seen: string[] = [];
  const server = await createTestServer({
    env: {
      ORBIT_PILOT_FEATURES: "lens",
      ALLOW_SIGNUP: "true",
      LOCAL_SPEECH_URL: "http://speech:8000/v1",
      READ_ALOUD_URL: "http://read-aloud:8880/v1",
    },
    speechFetch: (async (url, init) => {
      if (!(init?.body instanceof FormData)) throw Error("Expected multipart audio");
      const file = init.body.get("file") as File;
      seen.push(String(url) + " " + file.type);
      return Response.json({ text: " Hello " });
    }) as typeof fetch,
    readAloud: {
      model: "kokoro",
      streamPcm: async ({ voiceSlot }) => {
        seen.push("stream " + voiceSlot);
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3, 4]));
            controller.close();
          },
        });
      },
      speaks: (l) => l === "en",
      speak: async ({ text }) => {
        seen.push(text);
        return new Uint8Array([1, 2, 3]);
      },
    },
  });
  try {
    const owner = browser(server);
    await signUp(owner, "host@example.com");
    const { orgId, channelId, agentId } = await seedOrg(owner);
    const peer = await joinByInvitation(server, owner, orgId, "peer@example.com");
    const lens = "/api/app/organizations/" + orgId + "/lens";
    expect((await browser(server)(lens + "/audio")).status).toBe(401);
    expect(await (await owner(lens + "/audio")).json()).toEqual({ transcribe: true, speak: ["en"] });
    const { agents } = (await (await owner(lens)).json()) as { agents: { agentId: string; target: string }[] };
    const id = crypto.randomUUID();
    const root = lens + "/calls/" + id;
    const audio = (type: string, size = 30) =>
      owner(root + "/transcribe?lang=pt", {
        method: "POST",
        headers: { "content-type": type },
        body: new Uint8Array(size),
      });
    expect((await audio("audio/webm")).status).toBe(404);
    expect(
      (
        await owner(lens + "/calls", {
          json: {
            op: "start",
            channelId,
            id,
            allowApi: true,
            targets: [agents.find((a) => a.agentId === agentId)!.target],
          },
        })
      ).status,
    ).toBe(200);
    const speech = { json: { text: "Hi", language: "en" } };
    const raw = { method: "POST", headers: { "content-type": "audio/webm" }, body: new Uint8Array(8) };
    expect((await owner(root + "/transcribe?lang=en", { ...raw, origin: "https://foreign.example" })).status).toBe(403);
    expect((await owner(lens + "/calls", raw)).status).toBe(415);
    expect((await peer(root + "/speak", speech)).status).toBe(404);
    expect((await audio("audio/webm", 2100000)).status).toBe(413);
    expect((await audio("text/plain")).status).toBe(415);
    for (const format of ["audio/webm;codecs=opus", "audio/mp4"])
      expect(await (await audio(format)).json()).toEqual({ text: "Hello" });
    const request = { headers: { accept: "audio/pcm" }, json: { ...speech.json, voiceSlot: 3 } };
    expect((await peer(root + "/speak", request)).status).toBe(404);
    expect((await owner(root + "/speak", { json: { ...speech.json, voiceSlot: 8 } })).status).toBe(400);
    const pcm = await owner(root + "/speak", request);
    expect(pcm.headers.get("content-type")).toBe("audio/pcm");
    expect(new Uint8Array(await pcm.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3, 4]));
    const mp3 = await owner(root + "/speak", speech);
    expect(mp3.headers.get("content-type")).toBe("audio/mpeg");
    expect(mp3.headers.get("cache-control")).toContain("no-store");
    expect(new Uint8Array(await mp3.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
    await owner(lens + "/calls", { json: { op: "end", channelId, id } });
    expect((await owner(root + "/speak", speech)).status).toBe(404);
    expect(seen).toEqual([
      "http://speech:8000/v1/audio/transcriptions audio/webm",
      "http://speech:8000/v1/audio/transcriptions audio/mp4",
      "stream 3",
      "Hi",
    ]);
  } finally {
    await server.close();
  }
}, 90000);
