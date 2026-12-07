/**
 * The emails' space pictures (ADR 0069 addendum of 2026-12-07), cut from the official Orbit artwork and the painted
 * Orbis the app shows, never redrawn: `node docs/design/brand/email-space.mjs` from the repo's root, with Playwright's
 * Chromium at hand, then commit what changed. Writes, at twice the size shown:
 *   apps/web/public/email/hero-v1.jpg        526×286: the official logo picture whole (planet, red orbit, its three
 *                                            Orbis, the wordmark and the horizon), the card's hero
 *   apps/web/public/email/horizon-v1.jpg     486×44: the official picture's own horizon, the floor the crew floats over
 *   apps/web/public/email/orbi-<name>-v1.png 56×56: each painted Orbi (packages/ui/src/agent/painted.ts) with its
 *                                            glad digital eyes, on transparent, and amber as Nova turned to gold
 *   apps/web/public/email/stars-dark-v1.png  the night page's stars, a 400×400 tile
 *   apps/web/public/email/stars-light-v1.png the light page's, the same stars in a faint lilac
 * A changed picture gets a new file name: Gmail's image proxy caches by name.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const OUT = join(ROOT, "apps/web/public/email");
const url = (path, type) => `data:${type};base64,${readFileSync(join(ROOT, path)).toString("base64")}`;
const SCALE = 2;

/** Where each painting's eyes are, as fractions of its picture (ORBI_META in packages/ui/src/agent/painted.ts). */
const EYES = {
  kepler: [
    [0.2886, 0.3667, 0.2127, 0.2424],
    [0.5316, 0.3606, 0.2354, 0.2515],
  ],
  argo: [
    [0.2753, 0.3701, 0.2182, 0.2478],
    [0.5273, 0.3642, 0.239, 0.2567],
  ],
  vega: [
    [0.2416, 0.3524, 0.2701, 0.2711],
    [0.5169, 0.3554, 0.239, 0.262],
  ],
  lyra: [
    [0.2703, 0.3683, 0.227, 0.2365],
    [0.527, 0.3533, 0.2486, 0.2575],
  ],
  orion: [
    [0.2932, 0.3684, 0.2114, 0.2368],
    [0.5386, 0.3632, 0.2273, 0.2421],
  ],
  nova: [
    [0.2965, 0.3784, 0.2165, 0.2432],
    [0.5459, 0.3703, 0.2376, 0.2541],
  ],
  cosmo: [
    [0.2671, 0.3616, 0.2215, 0.2521],
    [0.516, 0.3534, 0.2374, 0.2658],
  ],
};
/** The sheet's cells (EYE_FACES) and the one the emails show: glad. */
const CELLS = 13;
const GLAD = 1;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent("<canvas id=c></canvas>");
const write = (file, data) => {
  writeFileSync(join(OUT, file), Buffer.from(data.slice(data.indexOf(",") + 1), "base64"));
  console.log(`apps/web/public/email/${file}`);
};

// The hero and the horizon: the official picture, cropped, never painted over.
const OFFICIAL = url("packages/ui/scripts/lit-mark/orbit-logo-official.png", "image/png");
const cut = (w, h, crop, quality) =>
  page.evaluate(
    async ([src, w, h, k, quality]) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.getElementById("c");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      g.drawImage(img, k.x, k.y, k.w, k.h, 0, 0, w, h);
      return c.toDataURL("image/jpeg", quality);
    },
    [OFFICIAL, w, h, crop, quality],
  );
// 1672×941: the whole width, 15 px off the top and bottom, so 526 wide is 286 tall.
write("hero-v1.jpg", await cut(526 * SCALE, 286 * SCALE, { x: 0, y: 15, w: 1672, h: 909 }, 0.86));
// The horizon's glow, the picture's lowest band.
write("horizon-v1.jpg", await cut(486 * SCALE, 44 * SCALE, { x: 0, y: 790, w: 1672, h: 151 }, 0.86));

// Each painted Orbi: its body, then each eye's glad cell in the eye's own box, in a square with room for its ring.
const ORBI = 56 * SCALE;
for (const [name, gold] of [...Object.keys(EYES).map((n) => [n, false]), ["nova", true]]) {
  const body = url(`apps/web/public/orbis/${name}-l.webp`, "image/webp");
  const sheets = [0, 1].map((i) => url(`apps/web/public/orbis/${name}-l-eye${i}-faces.webp`, "image/webp"));
  const png = await page.evaluate(
    async ([body, sheets, eyes, size, cells, glad, gold]) => {
      const load = async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        return img;
      };
      const b = await load(body);
      const s = await Promise.all(sheets.map(load));
      // At the painting's own size first, then scaled down once: the eyes stay sharp.
      const full = document.createElement("canvas");
      full.width = b.naturalWidth;
      full.height = b.naturalHeight;
      const f = full.getContext("2d");
      f.drawImage(b, 0, 0);
      eyes.forEach((e, i) => {
        const cw = s[i].naturalWidth / cells;
        const W = b.naturalWidth;
        const H = b.naturalHeight;
        f.drawImage(s[i], glad * cw, 0, cw, s[i].naturalHeight, e[0] * W, e[1] * H, e[2] * W, e[3] * H);
      });
      const c = document.getElementById("c");
      c.width = size;
      c.height = size;
      const g = c.getContext("2d");
      g.clearRect(0, 0, size, size);
      g.imageSmoothingQuality = "high";
      if (gold) g.filter = "hue-rotate(38deg) saturate(1.15)";
      const k = Math.min(size / full.width, size / full.height);
      const w = full.width * k;
      const h = full.height * k;
      g.drawImage(full, (size - w) / 2, (size - h) / 2, w, h);
      return c.toDataURL("image/png");
    },
    [body, sheets, EYES[name], ORBI, CELLS, GLAD, gold],
  );
  write(`orbi-${gold ? "gold" : name}-v1.png`, png);
}

// The page's stars: a fixed scatter (a seeded walk, so a rerun draws the same tile), a few with a soft glow.
for (const [file, colour, glow] of [
  ["stars-dark-v1.png", "255,255,255", 0.75],
  ["stars-light-v1.png", "120,110,190", 0.4],
]) {
  const png = await page.evaluate(
    ([size, colour, glow]) => {
      let seed = 7;
      const rnd = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };
      const c = document.getElementById("c");
      c.width = size;
      c.height = size;
      const g = c.getContext("2d");
      g.clearRect(0, 0, size, size);
      for (let i = 0; i < 70; i++) {
        const x = rnd() * size;
        const y = rnd() * size;
        const r = 0.5 + rnd() ** 4 * 2.4;
        const a = (0.15 + rnd() ** 2 * 0.85) * glow;
        if (r > 1.8) {
          const h = g.createRadialGradient(x, y, 0, x, y, r * 4);
          h.addColorStop(0, `rgba(${colour},${a * 0.35})`);
          h.addColorStop(1, `rgba(${colour},0)`);
          g.fillStyle = h;
          g.fillRect(x - r * 4, y - r * 4, r * 8, r * 8);
        }
        g.fillStyle = `rgba(${colour},${a})`;
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
      }
      return c.toDataURL("image/png");
    },
    [400 * SCALE, colour, glow],
  );
  write(file, png);
}
await browser.close();
