import { expect, test } from "bun:test";
import { blocksChars, type ModelRequest, promptChars, supportsDirectAudio } from "@cyryx-orbit/providers";
import type { Agent } from "../src/agents";
import { ModelBrain } from "../src/brains/model";
import type { BrainTurn } from "../src/brains/types";
import type { ModelGateway } from "../src/gateway";

const turn = (model: string): BrainTurn => ({
  runId: "run-1",
  orgId: "org-1",
  agentId: "agent-1",
  personId: "person-1",
  channelId: "channel-1",
  threadRootId: null,
  system: "",
  messages: [],
  tools: [],
  model,
  trigger: "transcript",
});

const run = async (model: string, withAudio = true) => {
  const requests: ModelRequest[] = [];
  const gateway = {
    async stream(request: ModelRequest) {
      requests.push(request);
      return {
        text: "heard",
        content: [{ type: "text" as const, text: "heard" }],
        model,
        stopReason: "end_turn" as const,
        usage: { inputTokens: 5, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        costNanoUsd: 0,
        recordId: "usage-1",
      };
    },
  } as unknown as ModelGateway;
  const brain = new ModelBrain({
    gateway,
    agent: { id: "agent-1", orgId: "org-1", model } as Agent,
    conversation: () => ({
      system: [{ text: "system" }],
      messages: [{ role: "user", content: "[Ana]: transcript" }],
      notesAt: 0,
    }),
    audio: withAudio ? { mediaType: "audio/mp4", data: "YXVkaW8=", durationMs: 1200 } : null,
  });
  for await (const _event of brain.run(turn(model), {
    signal: new AbortController().signal,
    async executeTool() {
      return { content: "" };
    },
  })) {
    // Drain the neutral events so the gateway call completes.
  }
  return requests[0];
};

test("ModelBrain sends an approved ephemeral attachment through the gateway; absent audio keeps the transcript", async () => {
  expect(await run("gpt-6.2-sol")).toMatchObject({ messages: [{ role: "user", content: "[Ana]: transcript" }] });
  expect(await run("gemini-4-hydrogen")).toMatchObject({
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "[Ana]: transcript" },
          { type: "audio", mediaType: "audio/mp4", data: "YXVkaW8=", durationMs: 1200 },
        ],
      },
    ],
  });
  expect(await run("claude-sonnet-5-5", false)).toMatchObject({
    messages: [{ role: "user", content: "[Ana]: transcript" }],
  });
});

test("direct audio support is protocol/format bounded and prompt reservation ignores byte size", () => {
  expect(supportsDirectAudio("gemini-4-hydrogen", "audio/mp4")).toBe(true);
  expect(supportsDirectAudio("gemini-4-hydrogen", "video/mp4")).toBe(false);
  expect(supportsDirectAudio("gpt-6.2-sol", "audio/mp4")).toBe(false);
  const audio = (data: string) => [{ type: "audio" as const, mediaType: "audio/mp4", data, durationMs: 60_000 }];
  expect(
    blocksChars([{ type: "tool_use", id: "1", name: "example", input: { type: "audio", data: "nested" } }]),
  ).toBeGreaterThan(0);
  expect(blocksChars(audio("YQ=="))).toBe(blocksChars(audio("YQ==".repeat(100_000))));
  const request = (data: string) => ({
    system: "system",
    messages: [{ role: "user" as const, content: audio(data) }],
  });
  expect(promptChars(request("YQ=="))).toBe(promptChars(request("YQ==".repeat(100_000))));
});
