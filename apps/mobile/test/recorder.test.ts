import { describe, expect, test } from "bun:test";
import { drawAccessory, drawAgent } from "@cyryx-orbit/ui/agent/engine";
import { arcSweep, asCtx, compile, cornerRadii, RecordingContext, rectsToSvg } from "../src/agent/recorder";

describe("arcSweep (canvas ellipse → Skia arc)", () => {
  test("clockwise half turns, as the eyes draw them", () => {
    expect(arcSweep(Math.PI, 0)).toEqual({ start: 180, sweep: 180 });
    expect(arcSweep(0, Math.PI)).toEqual({ start: 0, sweep: 180 });
  });
  test("a full turn stays a full turn", () => {
    expect(arcSweep(0, Math.PI * 2).sweep).toBe(360);
  });
  test("anticlockwise sweeps are negative", () => {
    expect(arcSweep(0, Math.PI, true).sweep).toBeCloseTo(-180);
  });
});

describe("cornerRadii", () => {
  test("a number applies to all corners", () => {
    expect(cornerRadii(4, 20, 20)).toEqual([4, 4, 4, 4]);
  });
  test("four values keep their order (tl, tr, br, bl) and are clamped to half the box", () => {
    expect(cornerRadii([3, 3, 3, 1], 20, 20)).toEqual([3, 3, 3, 1]);
    expect(cornerRadii([30, 2, 2, 2], 20, 10)).toEqual([5, 2, 2, 2]);
  });
  test("two and three values follow the canvas spec", () => {
    expect(cornerRadii([1, 2], 20, 20)).toEqual([1, 2, 1, 2]);
    expect(cornerRadii([1, 2, 3], 20, 20)).toEqual([1, 2, 3, 2]);
  });
});

describe("RecordingContext + compile", () => {
  test("records the engine's whole agent: body cells, clip, eyes", () => {
    const rec = new RecordingContext();
    drawAgent(asCtx(rec), 0, 0, 40, { color: "teal", eyes: "round", pose: { turn: [0.4, 0.1] } });
    const ops = rec.commands.map((c) => c.op);
    expect(ops).toContain("clip");
    expect(ops).toContain("fillRect");
    expect(ops).toContain("fill");
    expect(ops.filter((o) => o === "save").length).toBe(ops.filter((o) => o === "restore").length);
  });

  test("the planet is solid fills under a circle clip, and compile keeps every rect", () => {
    const rec = new RecordingContext();
    drawAgent(asCtx(rec), 0, 0, 64, { color: "sky", eyes: "dots" });
    const cells = rec.commands.filter((c) => c.op === "fillRect").length;
    const compiled = compile(rec.commands);
    const groups = compiled.filter((c) => c.op === "rects");
    // The shading is a stack of discs (fills), not a grid of cells.
    expect(rec.commands.filter((c) => c.op === "fill").length).toBeGreaterThan(10);
    expect(rec.commands.some((c) => c.op === "clip")).toBe(true);
    const total = groups.reduce((n, g) => n + (g.op === "rects" ? g.rects.length / 4 : 0), 0);
    expect(total).toBe(cells);
  });

  test("an accessory's shapes are recorded too, a tilted one under its own turn", () => {
    const rec = new RecordingContext();
    drawAgent(asCtx(rec), 0, 0, 48, {
      color: "amber",
      eyes: "round",
      after: (ctx, s, frame) => drawAccessory(ctx, s, "dish", frame, 0, false),
    });
    const inks = new Set(rec.commands.flatMap((c) => (c.op === "fill" || c.op === "stroke" ? [c.color] : [])));
    expect(inks.has("#c9d0da")).toBe(true);
    expect(inks.has("#f2c14e")).toBe(true);
    expect(rec.commands.some((c) => c.op === "rotate")).toBe(true);
  });

  test("save/restore restore the style", () => {
    const rec = new RecordingContext();
    rec.fillStyle = "#111111";
    rec.save();
    rec.fillStyle = "#222222";
    rec.restore();
    rec.fillRect(0, 0, 1, 1);
    expect(rec.commands.at(-1)).toEqual({ op: "fillRect", x: 0, y: 0, w: 1, h: 1, color: "#111111" });
  });

  test("fill keeps a copy of the path", () => {
    const rec = new RecordingContext();
    rec.beginPath();
    rec.moveTo(0, 0);
    rec.lineTo(1, 1);
    rec.fill();
    rec.lineTo(2, 2);
    const fill = rec.commands[0];
    expect(fill?.op === "fill" ? fill.path.length : -1).toBe(2);
  });
});

test("rectsToSvg writes closed rectangles", () => {
  expect(rectsToSvg([0, 0, 2, 3, 1.5, 2, 1, 1])).toBe("M0 0h2v3h-2ZM1.5 2h1v1h-1Z");
});

describe("what the painted Orbis add (ADR 0280)", () => {
  test("a picture is recorded with its box, and with its opacity and filter only when set", () => {
    const rec = new RecordingContext();
    const pic = { id: "body" };
    rec.drawImage(pic, 1, 2, 30, 40);
    rec.save();
    rec.globalAlpha = 0.5;
    rec.filter = "hue-rotate(38deg) saturate(1.15)";
    rec.drawImage(pic, 0, 0, 10, 10);
    rec.restore();
    rec.drawImage(pic, 0, 0, 10, 10);
    const images = rec.commands.filter((c) => c.op === "image");
    expect(images[0]).toEqual({ op: "image", image: pic, x: 1, y: 2, w: 30, h: 40 });
    expect(images[1]).toMatchObject({ look: { alpha: 0.5, filter: "hue-rotate(38deg) saturate(1.15)" } });
    // Restored: the third draws plain again.
    expect(images[2]).not.toHaveProperty("look");
  });

  test("rect and arc add to the path, and a glow rides on the fill", () => {
    const rec = new RecordingContext();
    rec.beginPath();
    rec.rect(0, 0, 4, 2);
    rec.clip();
    rec.beginPath();
    rec.arc(5, 5, 2, 0, Math.PI * 2);
    rec.shadowColor = "#ffffff";
    rec.shadowBlur = 6;
    rec.fill();
    const [clip, fill] = rec.commands;
    expect(clip).toMatchObject({ op: "clip" });
    expect(clip && "path" in clip ? clip.path.at(-1) : null).toEqual({ k: "Z" });
    expect(fill).toMatchObject({ op: "fill", look: { glow: { color: "#ffffff", blur: 6 } } });
    expect(fill && "path" in fill ? fill.path[0] : null).toMatchObject({ k: "A", x: 3, y: 3, w: 4, h: 4 });
  });

  test("the drawn planet records exactly as before: no look on any of its marks", () => {
    const rec = new RecordingContext();
    drawAgent(asCtx(rec), 0, 0, 64, { color: "sky", eyes: "dots" });
    expect(rec.commands.some((c) => "look" in c)).toBe(false);
  });
});
