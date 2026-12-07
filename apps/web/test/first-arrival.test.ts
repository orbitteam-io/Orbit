import { expect, test } from "bun:test";
import { firstArrivalPlan, NEWCOMER_DAYS } from "../src/lib/arrival";

const now = Date.parse("2026-12-07T12:00:00Z");
const daysAgo = (d: number) => new Date(now - d * 86_400_000).toISOString();
const base = { seen: false, joinedAt: daysAgo(1), welcomeShown: false, dialogOpen: false, now };

test("a newcomer's first visit: the crew greets them, once", () => {
  expect(firstArrivalPlan(base)).toBe("greet");
  expect(firstArrivalPlan({ ...base, seen: true })).toBe("settled");
});

test("someone who joined long ago, or whose join isn't known, is never greeted", () => {
  expect(firstArrivalPlan({ ...base, joinedAt: daysAgo(NEWCOMER_DAYS + 1) })).toBe("settled");
  expect(firstArrivalPlan({ ...base, joinedAt: undefined })).toBe("settled");
});

test("the welcome tour is the arrival already; another dialog on screen makes the crew wait", () => {
  expect(firstArrivalPlan({ ...base, welcomeShown: true })).toBe("settled");
  expect(firstArrivalPlan({ ...base, dialogOpen: true })).toBe("wait");
});
