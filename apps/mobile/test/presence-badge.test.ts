import { describe, expect, test } from "bun:test";
import { badgeCell, badgeFills, badgeOverhang, badgePaths } from "../src/ui/presence-badge";

const layer = (paths: { tone: string; d: string }[], tone: string) => paths.find((p) => p.tone === tone)?.d ?? "";
/** Every coordinate a path names (after M, L, h/v steps aside), to keep it inside the badge. */
const points = (d: string) => [...d.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);

describe("the presence badge on the phone (ADR 0084)", () => {
  test("a round dot over the surface's ring, as the web draws it", () => {
    const { size, paths } = badgePaths("online", true);
    expect(size).toBe(11);
    expect(paths.map((p) => p.tone)).toEqual(["ring", "base"]);
    expect(layer(paths, "ring")).toContain("a5.5 5.5");
    expect(layer(paths, "base")).toContain("a4.25 4.25");
  });

  test("busy, away and at work carry the white mark; online none", () => {
    for (const presence of ["busy", "away", "working"] as const) {
      expect(layer(badgePaths(presence).paths, "mark")).not.toBe("");
    }
    expect(layer(badgePaths("online").paths, "mark")).toBe("");
    // Waiting on you: a hole through the dot, wound the other way.
    expect(layer(badgePaths("waiting").paths, "base")).toContain("a1.4 1.4 0 1 0");
  });

  test("offline is an empty outline, hidden a dashed one; without a ring the grid is 9", () => {
    const { size, paths } = badgePaths("offline", false);
    expect(size).toBe(9);
    expect(paths.some((p) => p.tone === "ring")).toBe(false);
    expect(layer(paths, "base")).toContain("a3.3 3.3 0 1 0");
    expect((layer(badgePaths("hidden", false).paths, "base").match(/M/g) ?? []).length).toBe(8);
  });

  test("every point stays inside the badge", () => {
    for (const presence of ["online", "away", "busy", "offline", "hidden", "working", "waiting"] as const) {
      for (const ring of [true, false]) {
        const { size, paths } = badgePaths(presence, ring);
        for (const p of paths)
          for (const [x, y] of points(p.d)) {
            expect(x).toBeGreaterThanOrEqual(-0.001);
            expect(y).toBeGreaterThanOrEqual(-0.001);
            expect(x).toBeLessThanOrEqual(size + 0.001);
            expect(y).toBeLessThanOrEqual(size + 0.001);
          }
      }
    }
  });

  test("colors: the mark is white, the ring is the surface's, light and dark themes differ", () => {
    const light = badgeFills("busy", false, "#ffffff");
    const dark = badgeFills("busy", true, "#0f0f0e");
    expect(light.mark).toBe("#ffffff");
    expect(light.ring).toBe("#ffffff");
    expect(dark.ring).toBe("#0f0f0e");
    expect(light.base).not.toBe(dark.base);
    expect(new Set([light.base, light.light, light.deep]).size).toBe(3);
  });

  test("small faces get small cells, profiles big ones", () => {
    expect(badgeCell(26)).toBe(0.9);
    expect(badgeCell(44)).toBe(1.1);
    expect(badgeCell(52)).toBe(1.1);
    expect(badgeCell(104)).toBe(1.6);
    expect(badgeOverhang(1.1)).toBe(3);
  });
});
