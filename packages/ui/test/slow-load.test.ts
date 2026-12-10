import { describe, expect, test } from "bun:test";
import { SLOW_LOAD_MS, STUCK_LOAD_MS, slowLoadStage } from "../src/components/SlowLoadNotice";

describe("a wait that lasts says so", () => {
  test("nothing while nothing loads or the wait is short", () => {
    expect(slowLoadStage(null, 50_000)).toBe("none");
    expect(slowLoadStage(1000, 1000 + SLOW_LOAD_MS - 1)).toBe("none");
  });
  test("still loading after a few seconds, then taking longer than usual", () => {
    expect(slowLoadStage(1000, 1000 + SLOW_LOAD_MS)).toBe("slow");
    expect(slowLoadStage(1000, 1000 + STUCK_LOAD_MS - 1)).toBe("slow");
    expect(slowLoadStage(1000, 1000 + STUCK_LOAD_MS)).toBe("stuck");
  });
});
