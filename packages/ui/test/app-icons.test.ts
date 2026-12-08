import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  APP_ICONS,
  MADE_ICON_ACCESSORIES,
  MADE_ICON_COLORS,
  MADE_ICON_FACES,
  MADE_ICON_POSES,
  MADE_ICON_SKIES,
  madeIconId,
  madeIcons as madeIconList,
} from "../../client/src/lib/app-icons";
import { ico, png, render, resize } from "../scripts/app-icons/raster.mjs";
import {
  APP_ICON_IDS,
  MADE_ACCESSORIES,
  MADE_COLORS,
  MADE_FACES,
  MADE_POSES,
  MADE_SKIES,
  madeIcons,
  madeId,
  madeScene,
  monoLayers,
  SCENES,
  type SceneLayer,
} from "../scripts/app-icons/scenes.mjs";

const ROOT = join(import.meta.dir, "..", "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path));
/** A PNG's width and height (its IHDR). */
const sizeOf = (bytes: Buffer) => [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
/** An .ico's images' sizes (0 is 256). */
const icoSizes = (bytes: Buffer) => Array.from({ length: bytes.readUInt16LE(4) }, (_, i) => bytes[6 + 16 * i] || 256);

describe("app icons (ADR 0179)", () => {
  test("the generator, the apps and the desktop app list the same icons", () => {
    expect(APP_ICON_IDS).toEqual([...APP_ICONS]);
    const rust = readFileSync(join(ROOT, "apps/desktop/src-tauri/src/app_icon.rs"), "utf8");
    expect([...rust.matchAll(/icon!\("(\w+)"\)/g)].map((m) => m[1])).toEqual([...APP_ICONS]);
  });

  test("every icon's files are there, at their sizes", () => {
    for (const id of APP_ICONS) {
      const phone = `apps/mobile/assets/app-icons/${id}`;
      for (const look of ["ios", "ios-dark", "ios-tinted"])
        expect(sizeOf(read(`${phone}/${look}.png`))).toEqual([1024, 1024]);
      expect(sizeOf(read(`${phone}/preview.png`))).toEqual([180, 180]);
      expect(sizeOf(read(`apps/web/public/app-icons/${id}.png`))).toEqual([160, 160]);
      expect(icoSizes(read(`apps/web/public/app-icons/${id}.ico`))).toEqual([16, 32, 48]);
    }
    expect(icoSizes(read("apps/web/public/favicon.ico"))).toEqual([16, 32, 48]);
    expect(sizeOf(read("apps/web/public/apple-touch-icon.png"))).toEqual([180, 180]);
    expect(sizeOf(read("apps/web/public/app-icons/night-sky.png"))).toEqual([512, 512]);
    // The web app manifest's (ADR 0249), all opaque (a PNG's color type 2: RGB, no alpha).
    for (const [name, size] of [
      ["icon-192.png", 192],
      ["icon-512.png", 512],
      ["icon-maskable-512.png", 512],
    ] as const) {
      const bytes = read(`apps/web/public/${name}`);
      expect(sizeOf(bytes)).toEqual([size, size]);
      expect(bytes[25]).toBe(2);
    }
  });

  test("the icons a person makes: the generator and the apps list the same parts", () => {
    expect(MADE_SKIES).toEqual([...MADE_ICON_SKIES]);
    expect(MADE_COLORS).toEqual([...MADE_ICON_COLORS]);
    expect(MADE_FACES).toEqual([...MADE_ICON_FACES]);
    expect(MADE_ACCESSORIES).toEqual([...MADE_ICON_ACCESSORIES]);
    expect(MADE_POSES).toEqual([...MADE_ICON_POSES]);
    expect(madeIcons().map(madeId)).toEqual(madeIconList().map(madeIconId));
    for (const sky of MADE_SKIES)
      for (const name of [sky, `${sky}-peek`])
        expect(sizeOf(read(`apps/mobile/assets/app-icons/made/${name}.png`))).toEqual([360, 360]);
  });

  test("a made icon's agent leans in, in its color and with its face", () => {
    const picture = (icon: { sky: string; color: string; look: string; pose?: string }) =>
      [...render(64, madeScene(icon), { k: 16 }).px].join();
    const leaning = picture({ sky: "night", color: "rose", look: "heart", pose: "peek" });
    expect(leaning).not.toBe(picture({ sky: "night", color: "rose", look: "heart" }));
    expect(leaning).not.toBe(picture({ sky: "night", color: "rose", look: "round", pose: "peek" }));
    expect(leaning).not.toBe(picture({ sky: "night", color: "teal", look: "heart", pose: "peek" }));
    expect(leaning).not.toBe(picture({ sky: "sky", color: "rose", look: "heart", pose: "peek" }));
  });

  test("a made icon draws its face or its accessory on the agent", () => {
    /** How many of a 64 px picture's pixels are fully `hex`. */
    const count = (icon: { sky: string; color: string; look: string }, hex: [number, number, number]) => {
      const { px } = render(64, madeScene(icon), { k: 16 });
      let n = 0;
      for (let i = 0; i < px.length; i += 4)
        if (px[i] === hex[0] && px[i + 1] === hex[1] && px[i + 2] === hex[2] && px[i + 3] === 1) n++;
      return n;
    };
    const white: [number, number, number] = [255, 255, 255];
    // Every face has its eyes, and they are not all the plain pills (a 64 px picture tells most apart by size).
    const faces = MADE_FACES.map((look) => count({ sky: "night", color: "rose", look }, white));
    expect(faces.every((n) => n > 0)).toBe(true);
    expect(new Set(faces).size).toBeGreaterThanOrEqual(6);
    // The corona's gold is on the icon that wears it and on no other.
    const gold: [number, number, number] = [0xf2, 0xc1, 0x4e];
    expect(count({ sky: "night", color: "rose", look: "corona" }, gold)).toBeGreaterThan(0);
    expect(count({ sky: "night", color: "rose", look: "round" }, gold)).toBe(0);
    // The one-color icon keeps the accessory's shape.
    const mono = (look: string) =>
      render(64, monoLayers(madeScene({ sky: "night", color: "rose", look })), { k: 16 })
        .px.filter((_, i) => i % 4 === 3)
        .reduce((a, b) => a + b, 0);
    expect(mono("corona")).not.toBe(mono("halo"));
  });

  /** How many of a picture's whole pixels `is` takes, and the middle of them. */
  const spot = (px: Float32Array, N: number, is: (r: number, g: number, b: number) => boolean = () => true) => {
    let n = 0;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < px.length; i += 4)
      if (px[i + 3] === 1 && is(px[i] ?? 0, px[i + 1] ?? 0, px[i + 2] ?? 0)) {
        n++;
        sx += (i / 4) % N;
        sy += Math.floor(i / 4 / N);
      }
    return { n, x: sx / n, y: sy / n };
  };
  /** The official mark's red: its orbit is a family of glowing reds, not one. */
  const red = (r: number, g: number, b: number) => r > 150 && r > 2.2 * g && r > 2.2 * b;
  type Layer = SceneLayer;
  /** A scene's flat part (the one-color icon's shape, where the official mark draws it). */
  const part = (layers: Layer[], name: string) => monoLayers(layers.filter((l) => l.part === name));

  test("every shipped icon draws the official Orbit mark: the painted planet and its red orbit", () => {
    for (const id of APP_ICON_IDS)
      for (const look of ["light", "dark"] as const) {
        const { px } = render(128, SCENES[id][look](), { k: 8 });
        expect(spot(px, 128, red).n).toBeGreaterThan(40);
        const parts = SCENES[id][look]().map((l: Layer) => l.part);
        for (const name of ["agent", "ring"] as const) expect(parts).toContain(name);
      }
    // The Night's planet sits in the middle, its orbit reaching past it on both sides.
    const N = 128;
    const scene = SCENES.night.light();
    const planet = spot(render(N, part(scene, "agent"), { k: 1024 / N }).px, N);
    expect(Math.abs(planet.x - N / 2)).toBeLessThan(8);
    expect(Math.abs(planet.y - N / 2)).toBeLessThan(8);
    const lit = render(N, scene, { k: 1024 / N }).px;
    const reds: number[] = [];
    for (let i = 0; i < lit.length; i += 4)
      if (red(lit[i] ?? 0, lit[i + 1] ?? 0, lit[i + 2] ?? 0)) reds.push((i / 4) % N);
    expect(Math.min(...reds)).toBeLessThan(planet.x - 30);
    expect(Math.max(...reds)).toBeGreaterThan(planet.x + 30);
    // And the picture draws it there: the planet's lit side, up on its left, is bright.
    const at = (x: number, y: number) => [...lit.slice((y * N + x) * 4, (y * N + x) * 4 + 3)];
    expect(Math.max(...at(Math.round(planet.x - 6), Math.round(planet.y - 6)))).toBeGreaterThan(150);
  });

  test("the rising planet comes in from the bottom right, its orbit across the icon to the left", () => {
    for (const look of ["light", "dark"] as const) {
      const N = 128;
      const scene = SCENES.peekNight[look]();
      // That corner is the planet.
      const planet = render(N, part(scene, "agent"), { k: 1024 / N }).px;
      expect(planet[(N * N - 1) * 4 + 3]).toBe(1);
      const ring = spot(render(N, part(scene, "ring"), { k: 1024 / N }).px, N);
      expect(ring.n).toBeGreaterThan(0);
      expect(ring.x).toBeLessThan(N * 0.7);
    }
  });

  test("the favicons keep the mark inside their tile", () => {
    for (const N of [16, 32] as const) {
      const layers = SCENES.night.favicon(N);
      const { px } = render(N, layers);
      // The tile's corners are see-through, the mark's red is on it, and its orbit stays off the tile's edges.
      expect(px[3]).toBe(0);
      expect(spot(render(N * 8, layers, { k: 1 / 8 }).px, N * 8, red).n).toBeGreaterThan(0);
      const ring = render(N * 8, part(layers, "ring"), { k: 1 / 8 }).px;
      const xs: number[] = [];
      for (let i = 0; i < ring.length; i += 4) if ((ring[i + 3] ?? 0) > 0) xs.push((i / 4) % (N * 8));
      expect(xs.length).toBeGreaterThan(0);
      expect(Math.min(...xs) / 8).toBeGreaterThan(0.5);
      expect(Math.max(...xs) / 8).toBeLessThan(N - 0.5);
    }
  });
});

describe("the rasterizer", () => {
  const half = [{ mask: (x: number) => x < 2, color: () => "#ff0000" }];

  test("covers whole pixels inside a shape and averages on its edge", () => {
    const { px } = render(4, half);
    expect([...px.slice(0, 4)]).toEqual([255, 0, 0, 1]);
    expect([...px.slice(8, 12)]).toEqual([0, 0, 0, 0]);
    const edge = render(1, half, { k: 4 }).px;
    expect(edge[3]).toBeCloseTo(0.5);
  });

  test("scales down by averaging what each pixel covers", () => {
    const { px } = resize(render(4, half), 1);
    expect(px[0]).toBeCloseTo(127.5);
    expect(px[3]).toBeCloseTo(0.5);
  });

  test("writes PNG and ICO files", () => {
    const image = png(render(4, half));
    expect(image.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(sizeOf(image)).toEqual([4, 4]);
    expect(image[25]).toBe(6);
    expect(png(render(4, half), { opaque: true })[25]).toBe(2);
    expect(icoSizes(ico([{ size: 4, png: image }]))).toEqual([4]);
  });
});
