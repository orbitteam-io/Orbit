import { afterEach, describe, expect, test } from "bun:test";
import {
  drawPainted,
  EYE_FACES,
  eyeLids,
  ORBI_META,
  ORBI_NAMES,
  ORBI_WAYS,
  orbiOf,
  orbiWayOf,
  paintedLoaded,
  paintedReady,
  restPose,
  type Sprites,
  setPaintedLoader,
} from "../src/agent/painted";

afterEach(() => setPaintedLoader(null));

describe("painted Orbis (ADR 0280)", () => {
  test("each agent color has its own painting, amber borrowing Nova's and graphite Cosmo's", () => {
    expect(orbiOf("teal")).toBe("kepler");
    expect(orbiOf("sky")).toBe("argo");
    expect(orbiOf("violet")).toBe("vega");
    expect(orbiOf("green")).toBe("lyra");
    expect(orbiOf("indigo")).toBe("orion");
    expect(orbiOf("rose")).toBe("nova");
    expect(orbiOf("amber")).toBe("nova");
    expect(orbiOf("graphite")).toBe("cosmo");
    // No color is the default sky.
    expect(orbiOf(undefined)).toBe("argo");
  });

  test("a custom color goes to the nearest hue, a grey one to Cosmo", () => {
    expect(orbiOf("#7a7a7a")).toBe("cosmo");
    expect(ORBI_NAMES).toContain(orbiOf("#22c55e"));
    expect(orbiOf("#e11d48")).toBe("nova");
  });

  test("every painting's sphere and eyes sit inside it", () => {
    for (const name of ORBI_NAMES) {
      const m = ORBI_META[name];
      expect(m.sphere[2]).toBeGreaterThan(0.2);
      for (const e of m.eyes) {
        expect(e[0]).toBeGreaterThanOrEqual(0);
        expect(e[0] + e[2]).toBeLessThanOrEqual(1);
        expect(e[1] + e[3]).toBeLessThanOrEqual(1);
      }
    }
  });

  test("content at rest, serious at work, every reaction a face of the same digital eyes", () => {
    const rest = eyeLids({}, false);
    expect(rest.lid).toEqual([1, 1]);
    expect(rest.cheek).toBeGreaterThan(0);
    expect(rest.face).toBeUndefined();
    const work = eyeLids({}, false, true);
    expect(work.cheek).toBe(0);
    expect(work.lid[0]).toBeLessThan(1);
    expect(eyeLids({}, true).face).toEqual(["closed", "closed"]);
    expect(eyeLids({ blink: true }, false).lid[1]).toBeLessThan(0.2);
    const faces: [Parameters<typeof eyeLids>[0]["expression"], string][] = [
      ["happy", "glad"],
      ["heart", "heart"],
      ["star", "star"],
      ["dizzy", "spiral"],
      ["surprised", "wide"],
      ["angry", "angry"],
      ["sad", "sad"],
      ["cross", "squeeze"],
      ["closed", "closed"],
    ];
    for (const [expression, face] of faces) {
      expect(eyeLids({ expression }, false).face).toEqual([face, face] as never);
      expect(EYE_FACES).toContain(face as never);
    }
    expect(eyeLids({ expression: "wink" }, false).face).toEqual(["open", "glad"]);
    // At work a level lid of light; a glance aside slides the eyes' insides over.
    expect(eyeLids({}, false, true).face).toEqual(["half", "half"]);
    expect(eyeLids({ expression: "focus" }, false).face).toEqual(["half", "half"]);
    expect(eyeLids({ look: [-0.2, 0] }, false).face).toEqual(["left", "left"]);
    expect(eyeLids({ look: [0.2, 0] }, false).face).toEqual(["right", "right"]);
    // Without the sheet of faces the lids still say it.
    const wink = eyeLids({ expression: "wink" }, false).lid;
    expect(wink[0]).toBe(1);
    expect(wink[1]).toBeLessThan(0.2);
    expect(eyeLids({ expression: "angry" }, false).squint).toBeGreaterThan(0.2);
    expect(eyeLids({ expression: "surprised" }, false).widen).toBeGreaterThan(1);
  });

  test("with no pictures the drawn planet stands in; a loader's pictures are drawn once in", () => {
    const calls: string[] = [];
    const ctx = new Proxy(
      {},
      {
        get: (_t, key) => (key === "filter" ? "none" : (..._a: unknown[]) => calls.push(String(key))),
        set: () => true,
        has: () => true,
      },
    ) as unknown as CanvasRenderingContext2D;
    expect(drawPainted(ctx, 0, 0, 100, { color: "teal" })).toBe(false);
    let ready = false;
    const pic = {} as CanvasImageSource;
    setPaintedLoader(() => (ready ? ({ body: pic, eyes: [pic, pic] } as Sprites) : null));
    expect(paintedReady("teal")).toBe(false);
    ready = true;
    paintedLoaded();
    expect(paintedReady("teal")).toBe(true);
    expect(drawPainted(ctx, 0, 0, 100, { color: "teal" })).toBe(true);
    expect(calls.filter((c) => c === "drawImage")).toHaveLength(3);
    // Without its sheet of faces a reaction is drawn with the open eyes: the body and both eyes, nothing stroked.
    calls.length = 0;
    expect(drawPainted(ctx, 0, 0, 100, { color: "teal", pose: { expression: "dizzy" } })).toBe(true);
    expect(calls.filter((c) => c === "drawImage")).toHaveLength(3);
    // With it, each eye is its cell of the sheet (a source rectangle: nine arguments).
    const sheet = {} as CanvasImageSource;
    const drawn: unknown[][] = [];
    const ctx2 = new Proxy(
      {},
      {
        get: (_t, key) =>
          key === "filter" ? "none" : (...a: unknown[]) => (key === "drawImage" ? drawn.push(a) : undefined),
        set: () => true,
        has: () => true,
      },
    ) as unknown as CanvasRenderingContext2D;
    setPaintedLoader(
      () =>
        ({
          body: pic,
          eyes: [pic, pic],
          faces: {
            sheets: [sheet, sheet],
            cells: [
              [50, 40],
              [50, 40],
            ],
          },
        }) as Sprites,
    );
    expect(drawPainted(ctx2, 0, 0, 100, { color: "teal", pose: { expression: "heart" } })).toBe(true);
    const cells = drawn.filter((a) => a[0] === sheet);
    expect(cells).toHaveLength(2);
    expect(cells[0]?.length).toBe(9);
    expect(cells[0]?.[1]).toBe(EYE_FACES.indexOf("heart") * 50);
  });
});

describe("each Orbi's own ways (ADR 0280)", () => {
  test("every Orbi has faces of its own at rest, and a different rhythm", () => {
    const rhythms = new Set<number>();
    for (const name of ORBI_NAMES) {
      const way = ORBI_WAYS[name];
      expect(way.faces.length).toBeGreaterThan(0);
      expect(way.faces).not.toContain("angry");
      rhythms.add(way.every);
    }
    expect(rhythms.size).toBeGreaterThan(4);
    expect(orbiWayOf("rose")).toBe(ORBI_WAYS.nova);
  });

  test("at rest an Orbi makes its own faces over time", () => {
    const seen = new Set<string | undefined>();
    for (let t = 0; t < 400; t += 0.5) seen.add(restPose(t, 0.3, ORBI_WAYS.nova).expression);
    for (const face of ORBI_WAYS.nova.faces) expect(seen).toContain(face);
  });
});
