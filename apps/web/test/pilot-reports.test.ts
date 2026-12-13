import { expect, test } from "bun:test";
import { type PilotRun, usageCsv, usageStats } from "../src/features/master/Reports";

test("an empty report has no implicit zero and no synthetic history", () => {
  expect(usageStats([])).toMatchObject({ usd: null, median: null, calls: 0, decisions: 0 });
  expect(usageCsv([]).split("\r\n")).toHaveLength(1);
});
test("only priced calls are summed, unfinished runs have no duration and exports protect cells", () => {
  const row: PilotRun = {
    id: "r",
    agentId: "one",
    handle: ' =1+"two",',
    createdAt: "2026-01-01T00:00:00Z",
    status: "done",
    elapsedMs: 12000,
    decisions: 1,
    calls: 1,
    recordedUsd: 0.25,
    partial: false,
    unpriced: false,
  };
  expect(
    usageStats([
      row,
      { ...row, elapsedMs: 16000, recordedUsd: 0 },
      { ...row, recordedUsd: null, elapsedMs: null, unpriced: true },
    ]),
  ).toEqual({ usd: 0.25, median: 14000, calls: 3, decisions: 3, incomplete: true });
  expect(usageCsv([row])).toContain(`"' =1+""two"","`);
});
