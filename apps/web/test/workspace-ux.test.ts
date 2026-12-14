import { expect, test } from "bun:test";
import type { AppNotification } from "@cyryx-orbit/client";
import { effortLevelsFor } from "@cyryx-orbit/client/lib/brain-advanced";
import { openQuestions, readSquads, saveSquad } from "../src/lib/workspace-ux";

const group = { id: "launch", name: "Atlas", ids: ["argo", "nova", "vega"] };
test("a personal folder move preserves the other product, even after reload", () => {
  const before = [group, { id: "studio", name: "Studio", ids: ["mark", "john", "lia"] }];
  const saved = saveSquad(before, { ...group, ids: [...group.ids, "mark"] });
  expect(readSquads(JSON.stringify(saved)).find((x) => x.id === "studio")?.ids).toEqual(["john", "lia"]);
  expect(before[1]?.ids).toHaveLength(3);
  expect(readSquads("not-json")).toEqual([]);
  expect(readSquads('[{"ids":{}},null]')).toEqual([]);
});
const question: AppNotification = {
  id: "one",
  kind: "agent_question",
  waiting: true,
  actors: [{ id: "nova", type: "agent" }],
  count: 1,
  source: { channelId: "launch", messageId: "message", questionId: "question" },
  latest: {},
  readAt: "2026-01-01",
  doneAt: null,
  snoozedUntil: null,
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
};
test("a read but unresolved question still points to its original conversation", () => {
  const second = { ...question, id: "second", updatedAt: "2026-01-02" };
  expect(openQuestions([second, question]).get("nova")?.id).toBe("second");
  expect(openQuestions([question]).get("nova")?.source.channelId).toBe("launch");
});
test("never show a stale question badge or count an approval as a reply", () => {
  expect(
    openQuestions([
      { ...question, doneAt: "2026-01-02" },
      { ...question, kind: "approval" },
      { ...question, snoozedUntil: "2100-01-02" },
      { ...question, waiting: false },
      { ...question, latest: { expiresAt: "2001-01-01" } },
    ]).size,
  ).toBe(0);
});
test("do not promise unsupported effort levels on Codex or a model without a capability record", () => {
  expect(effortLevelsFor("claude_code", "claude-opus-5-5[1m]", [])).toEqual(["low", "medium", "high", "xhigh", "max"]);
  expect(effortLevelsFor("codex", "gpt-5", [])).toEqual(["low", "medium", "high"]);
  expect(effortLevelsFor("model", "unlisted", [])).not.toContain("max");
});
