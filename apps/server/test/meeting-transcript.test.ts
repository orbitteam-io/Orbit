import { expect, test } from "bun:test";
import { readTeamsTranscript } from "../scripts/meeting-transcript";

const request = { meetingId: "meetingABC=", callId: "call1", transcriptId: "file2=", authorized: true };
const token = "test-only-delegated-placeholder";
const row = {
  meetingId: request.meetingId,
  callId: request.callId,
  id: request.transcriptId,
  createdDateTime: "2026-12-01T17:20:30.65123Z",
};
const sample = "WEBVTT\n\n00:00:01.000 --> 00:00:06.000\nHello";
test("Graph transcript requires a matching occurrence, never forwards credentials or follows content URLs", async () => {
  const urls: string[] = [];
  const load = () =>
    readTeamsTranscript(request, token, async (url, init) => {
      expect(init.redirect).toBe("error");
      expect(init.method).toBe("GET");
      expect(new Headers(init.headers).get("authorization")).toBe(`Bearer ${token}`);
      urls.push(url);
      return url.endsWith("/content")
        ? new Response(sample)
        : Response.json({ value: [{ ...row, transcriptContentUrl: "https://example.com/invalid" }] });
    });
  const a = await load(),
    b = await load();
  expect(a).toEqual(b);
  expect(a.state).toBe("ready");
  expect(urls.slice(0, 2)).toEqual([
    "https://graph.microsoft.com/v1.0/me/onlineMeetings/meetingABC%3D/transcripts",
    "https://graph.microsoft.com/v1.0/me/onlineMeetings/meetingABC%3D/transcripts/file2%3D/content",
  ]);
  expect(JSON.stringify(a)).not.toContain(token);
});
test("Graph distinguishes missing, policy refusal and pending files and never retries a declined read", async () => {
  for (const [code, state] of [
    [401, "unauthorized"],
    [403, "forbidden"],
    [404, "missing"],
    [429, "processing"],
    [503, "processing"],
  ] as const) {
    let hits = 0;
    expect(
      (
        await readTeamsTranscript(request, token, async () => {
          hits++;
          return new Response(null, { status: code });
        })
      ).state,
    ).toBe(state);
    expect(hits).toBe(1);
  }
  const read = (value: unknown) => readTeamsTranscript(request, token, async () => Response.json(value));
  expect((await read({ value: [] })).state).toBe("missing");
  expect((await read({ value: [], "@odata.nextLink": "https://example.com/leak" })).state).toBe("incomplete");
  expect((await read({ value: [row, row] })).state).toBe("ambiguous");
  expect((await read({ value: [{ ...row, callId: "another" }] })).state).toBe("invalid");
  for (const [code, state] of [
    [403, "forbidden"],
    [404, "processing"],
    [202, "processing"],
  ] as const) {
    let hits = 0;
    const data = await readTeamsTranscript(request, token, async () =>
      ++hits === 1 ? Response.json({ value: [row] }) : new Response(null, { status: code }),
    );
    expect(data.state).toBe(state);
    expect(hits).toBe(2);
  }
  let hits = 0;
  const oversize = await readTeamsTranscript(request, token, async () =>
    ++hits === 1 ? Response.json({ value: [row] }) : new Response("x".repeat(1024 * 1024 + 1)),
  );
  expect(oversize.state).toBe("oversize");
  for (const invalid of [{ authorized: false }, { meetingId: ".." }, { transcriptId: "../../profiles" }]) {
    const result = await readTeamsTranscript({ ...request, ...invalid }, token, async () => {
      throw new Error("unexpected request");
    });
    expect(result.state).toBe("invalid");
  }
});
