import { expect, test } from "bun:test";
// The command line's logo lives in the MIT setup package: a literal grid, checked here against the mark's shape.
import { LOGO_MARK } from "../../setup/src/term";

test("the command line's logo is the Orbit mark on a 12×12 grid: a round planet, its ring across it and its satellite", () => {
  expect(LOGO_MARK).toHaveLength(12);
  for (const row of LOGO_MARK) expect(row).toMatch(/^[.3w]{12}$/);
  const cells = (ch: string) =>
    LOGO_MARK.flatMap((row, y) => [...row].flatMap((c, x) => (c === ch ? [[x, y] as [number, number]] : [])));
  const planet = cells("3");
  const ring = cells("w");
  expect(planet.length).toBeGreaterThan(30);
  expect(ring.length).toBeGreaterThan(12);
  // The planet is as wide as it is tall, and the ring reaches past it on both sides.
  const span = (list: [number, number][], axis: 0 | 1) => {
    const values = list.map((p) => p[axis]);
    return [Math.min(...values), Math.max(...values)] as const;
  };
  const [left, right] = span(planet, 0);
  const [top, bottom] = span(planet, 1);
  expect(right - left).toBe(bottom - top);
  expect(span(ring, 0)[0]).toBeLessThan(left);
  expect(span(ring, 0)[1]).toBeGreaterThan(right);
  // The satellite sits up on the right, the ring's other end down on the left.
  expect(LOGO_MARK[1]?.endsWith("ww")).toBe(true);
  expect(ring.some(([x, y]) => x === 0 && y > 6)).toBe(true);
});
