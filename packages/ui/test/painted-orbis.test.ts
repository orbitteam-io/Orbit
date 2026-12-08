import { afterEach, describe, expect, test } from "bun:test";
import { AGENT_ORBIS, AGENT_WORLDS, orbiOwnColor } from "@cyryx-orbit/tokens/look";
import { drawLedEyes, type LedShape } from "../src/agent/led-eyes";
import {
  drawOrbi,
  drawPainted,
  EYE_FACES,
  eyeLids,
  ORBI_META,
  ORBI_NAMES,
  ORBI_WAYS,
  orbiOf,
  orbiTint,
  orbiWayOf,
  paintedLoaded,
  paintedPending,
  paintedReady,
  restPose,
  type Sprites,
  setPaintedLoader,
  whenPainted,
} from "../src/agent/painted";
import { FADE_SECONDS, SCENE_SECONDS, SPACE_SCENES, sceneOrder, scenesAt } from "../src/sky/space-band";

afterEach(() => setPaintedLoader(null));

describe("painted Orbis (ADR 0280)", () => {
  test("each agent color has its own painting, amber borrowing Nova's and graphite Cosmo's; teal is never Kepler's", () => {
    // Kepler's painting is the navigator's alone (owner's decision, ADR 0280 addendum of 2026-12-08).
    expect(orbiOf("teal")).toBe("argo");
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

  test("Kepler only for the navigator; the world picks the body, the color tints it", () => {
    expect(orbiOf({ color: "teal", navigator: true })).toBe("kepler");
    expect(orbiOf({ color: "sky", world: "moon", navigator: true })).toBe("kepler");
    for (const w of AGENT_WORLDS) expect(orbiOf({ color: "teal", world: w })).not.toBe("kepler");
    // Every non-Kepler painting is some world's, so the world row shows them all.
    const bodies = new Set(AGENT_WORLDS.map((w) => orbiOf({ world: w })));
    expect([...bodies].sort()).toEqual(["argo", "cosmo", "lyra", "nova", "orion", "vega"]);
    expect(orbiOf({ color: "sky", world: "bands" })).toBe("vega");
    // Two colors on one body never look the same.
    expect(orbiTint({ color: "green", world: "ring" })).not.toBe(orbiTint({ color: "rose", world: "ring" }));
    expect(orbiTint({ color: "sky", world: "ring" })).toBeNull();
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

describe("only the painting (ADR 0280)", () => {
  const quiet = new Proxy(
    {},
    { get: (_t, key) => (key === "filter" ? "none" : () => undefined), set: () => true, has: () => true },
  ) as unknown as CanvasRenderingContext2D;

  test("while a painting loads the square stays empty; the planet only where none can come", () => {
    let state: Sprites | null | false = null;
    const pic = {} as CanvasImageSource;
    setPaintedLoader(() => state);
    let planet = 0;
    expect(paintedPending("teal")).toBe(true);
    expect(drawOrbi(quiet, 0, 0, 40, { color: "teal" }, () => planet++)).toBe(false);
    expect(planet).toBe(0);
    state = false;
    paintedLoaded();
    expect(paintedPending("teal")).toBe(false);
    drawOrbi(quiet, 0, 0, 40, { color: "teal" }, () => planet++);
    expect(planet).toBe(1);
    state = { body: pic, eyes: [pic, pic] };
    paintedLoaded();
    expect(drawOrbi(quiet, 0, 0, 40, { color: "teal" }, () => planet++)).toBe(true);
    expect(planet).toBe(1);
  });

  test("a picture drawn once waits for its paintings, and never forever", async () => {
    let state: Sprites | null = null;
    const pic = {} as CanvasImageSource;
    setPaintedLoader(() => state);
    let done = false;
    const waiting = whenPainted(["teal", "rose"]).then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    state = { body: pic, eyes: [pic, pic] };
    paintedLoaded();
    await waiting;
    expect(done).toBe(true);
    setPaintedLoader(() => null);
    const start = Date.now();
    await whenPainted(["teal"], "s", 30);
    expect(Date.now() - start).toBeGreaterThanOrEqual(25);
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

describe("the whole family (ADR 0280, addendum of 2026-12-08)", () => {
  test("57 paintings: the navigator's and 56 anyone may pick, each its own", () => {
    expect(ORBI_NAMES.length).toBe(57);
    expect(new Set(ORBI_NAMES).size).toBe(57);
    for (const o of AGENT_ORBIS) expect(ORBI_NAMES).toContain(o);
    expect(AGENT_ORBIS as readonly string[]).not.toContain("kepler");
  });

  test("a picked Orbi is worn as painted in its own color, tinted by any other; only the navigator wears Kepler", () => {
    expect(orbiOf({ color: "rose", world: "ice", orbi: "orb-12" })).toBe("orb-12");
    // Picking it sets its own color: as painted. A color picked after it tints it, as the editor's Color row does.
    expect(orbiTint({ color: orbiOwnColor("orb-12"), orbi: "orb-12" })).toBeNull();
    expect(orbiTint({ color: orbiOwnColor("orb-12").toUpperCase() as `#${string}`, orbi: "orb-12" })).toBeNull();
    expect(orbiTint({ orbi: "orb-12" })).toBeNull();
    expect(orbiTint({ color: "#2f6fd6", orbi: "nova" })).toMatch(/^hue-rotate\(/);
    for (const o of AGENT_ORBIS) expect(orbiOwnColor(o)).toMatch(/^#[0-9a-f]{6}$/);
    expect(orbiOf({ color: "teal", orbi: "kepler" as never })).not.toBe("kepler");
    expect(orbiOf({ color: "rose", orbi: "orb-12", navigator: true })).toBe("kepler");
  });

  test("every Orbi's sphere and eyes sit inside its picture", () => {
    for (const name of ORBI_NAMES) {
      const m = ORBI_META[name];
      for (const v of m.sphere) expect(v).toBeGreaterThan(0);
      for (const [x, y, w, h] of m.eyes) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(x + w).toBeLessThanOrEqual(1);
        expect(y + h).toBeLessThanOrEqual(1);
      }
    }
  });

  test("the digital eyes draw every face without throwing, on every kind of visor", () => {
    const calls: string[] = [];
    const ctx = new Proxy(
      {},
      {
        get: (_, k) =>
          typeof k === "string" && /^[a-z]/.test(k) ? (...a: unknown[]) => calls.push(`${k}${a.length}`) : undefined,
        set: () => true,
      },
    ) as CanvasRenderingContext2D;
    const eyes = [
      { x: 30, y: 40, w: 8, h: 14 },
      { x: 60, y: 40, w: 8, h: 14 },
    ] as const;
    for (const face of ["cap", "dash", "dash2", "slant", "arc"] as const)
      for (const shape of EYE_FACES as readonly LedShape[]) {
        const before = calls.length;
        drawLedEyes(ctx, [eyes[0], eyes[1]], { face, shape: [shape, shape], t: 1.5 });
        expect(calls.length).toBeGreaterThan(before);
      }
  });
});

describe("the space band's scenes (ADR 0280)", () => {
  test("the order never shows the same scene twice in a row, and every scene comes round", () => {
    for (const seed of [1, 7, 42, 999]) {
      const order = sceneOrder(seed, 6);
      for (let i = 1; i < order.length; i++) expect(order[i]).not.toBe(order[i - 1]);
      for (const scene of SPACE_SCENES) expect(order).toContain(scene);
    }
  });

  test("one scene holds, then the next fades in over the fade", () => {
    const order = sceneOrder(3, 4);
    const hold = scenesAt(order, 1);
    expect(hold.reduce((a, s) => a + s.weight, 0)).toBeCloseTo(1);
    expect(hold.find((s) => s.weight === 1)?.scene).toBe(order[0]);
    const mid = scenesAt(order, SCENE_SECONDS - FADE_SECONDS / 2);
    expect(mid.length).toBe(2);
    for (const s of mid) expect(s.weight).toBeGreaterThan(0);
  });
});
