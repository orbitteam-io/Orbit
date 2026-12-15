import { afterEach, expect, test } from "bun:test";
import {
  drawPainted,
  getOrbiStyle,
  onPaintedReady,
  paintedUrl,
  setOrbiStyle,
  setPaintedLoader,
  spriteName,
} from "../src/agent/painted";

afterEach(() => {
  setPaintedLoader(null);
  setOrbiStyle("dots");
});

test("Dots is the default for all nine identities and keeps explicit portraits", () => {
  expect(getOrbiStyle()).toBe("dots");
  for (const name of ["kepler", "nova", "orion", "cosmo", "lyra", "argo", "vega", "atlas", "sol"] as const) {
    const id = spriteName({ name: name.toUpperCase(), navigator: name === "kepler" });
    expect(id).toBe(name);
    expect(paintedUrl(id, "l")).toBe(`/orbis/dots/${name}-s-body.webp`);
  }
  expect(spriteName({ name: "Sol", orbi: "orb-21" })).toBe("orb-21");
  expect(paintedUrl("orb-21")).toBe("/orbis/orb-21-s.webp");
  expect(spriteName({ name: "Nova", navigator: true })).toBe("kepler");
});

test("switching to Space redraws once and restores separate visor art", () => {
  let count = 0;
  const stop = onPaintedReady(() => count++);
  try {
    setOrbiStyle("space");
    setOrbiStyle("space");
    expect(count).toBe(1);
    expect(paintedUrl("nova", "l")).toBe("/orbis/space/nova-l-body.webp");
    expect(paintedUrl("orb-21")).toBe("/orbis/orb-21-s.webp");
  } finally {
    stop();
  }
});

test("Dots paints one body with two animated ink eyes", () => {
  let draws = 0;
  let eyes = 0;
  const noop = () => {};
  const ctx = {
    arc: noop,
    beginPath: noop,
    roundRect: noop,
    fill: () => eyes++,
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    drawImage: () => draws++,
  } as unknown as CanvasRenderingContext2D;
  setPaintedLoader(() => ({ body: {} as CanvasImageSource, style: "dots", family: "atlas" }));
  expect(drawPainted(ctx, 0, 0, 32, { name: "Atlas" })).toBe(true);
  expect(draws).toBe(1);
  expect(eyes).toBe(2);
  expect(ctx.fillStyle).toBe("#111322");
});

test("specialists keep distinct geometry without color, sprites or a browser", () => {
  let commands: string[] = [];
  const recorder = new Proxy(
    {},
    {
      get: (_target, key) =>
        key === "createRadialGradient"
          ? undefined
          : (...args: number[]) => {
              commands.push(String(key), args.map((x) => Math.round(x * 100)).join(","));
            },
    },
  ) as CanvasRenderingContext2D;
  const render = (portrait: number, sleeping = false) => {
    commands = [];
    expect(drawPainted(recorder, 0, 0, 32, { portrait, sleeping })).toBe(true);
    return commands.join(" ");
  };
  for (const style of ["dots", "space"] as const) {
    setOrbiStyle(style);
    const shapes = new Set(Array.from({ length: 793 }, (_, i) => render(i + 1)));
    expect(shapes.size).toBe(793);
    // Workspace seeds must stay distinct even when their catalog outline and variant repeat.
    for (const seed of [794, 1600, 2406, 4294968089]) shapes.add(render(seed));
    expect(shapes.size).toBe(797);
    expect(render(1, true)).not.toEqual(render(1));
  }
});
