import { describe, expect, test } from "bun:test";
import { COMPUTER_KINDS, COMPUTER_STATES } from "@cyryx-orbit/ui/computer/portrait";
import { CellRecorder, cellsToSvg } from "../src/computer/cells";
import { portraitOps } from "../src/computer/ops";

describe("computer portraits on the phone (drawing commands for Skia)", () => {
  test("every kind and state comes out as fills and clips the replay draws, as an agent's do", () => {
    for (const kind of COMPUTER_KINDS)
      for (const state of COMPUTER_STATES) {
        const ops = portraitOps(kind, state, false, 1.2);
        expect(ops.filter((o) => o.op === "fill").length).toBeGreaterThan(8);
        for (const o of ops) if (o.op === "fill") expect(typeof o.color).toBe("string");
      }
  });

  test("an opaque color covers what was below; a translucent one stacks on a later layer", () => {
    const rec = new CellRecorder();
    rec.fillStyle = "#111111";
    rec.fillRect(2, 3, 1, 1);
    rec.fillStyle = "rgba(0,0,0,.5)";
    rec.fillRect(2, 3, 1, 1);
    rec.fillStyle = "#222222";
    rec.fillRect(5, 5, 1, 1);
    rec.fillStyle = "#333333";
    rec.fillRect(5, 5, 1, 1);
    expect(rec.runs()).toEqual([
      { color: "#111111", cells: [2, 3] },
      { color: "#333333", cells: [5, 5] },
      { color: "rgba(0,0,0,.5)", cells: [2, 3] },
    ]);
    rec.clearRect(0, 0, 48, 48);
    expect(rec.runs()).toEqual([]);
  });

  test("offline: no space on the screen; cells become unit squares", () => {
    const blue = (c: string) => {
      const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
      return m ? Number.parseInt(m[3] as string, 16) - Number.parseInt(m[1] as string, 16) > 40 : false;
    };
    const sky = (state: "online" | "offline") =>
      portraitOps("mac", state, false, 0).some((o) => (o.op === "rects" || o.op === "fill") && blue(o.color));
    expect(sky("online")).toBe(true);
    expect(sky("offline")).toBe(false);
    expect(cellsToSvg([1, 2, 3, 4])).toBe("M1 2h1v1h-1ZM3 4h1v1h-1Z");
  });
});
