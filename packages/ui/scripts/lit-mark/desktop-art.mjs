/**
 * The Windows installer's side pictures (apps/desktop/art/side.bmp and side-done.bmp, copied into the build by
 * apps/desktop/scripts/installer-art.ts): the official Orbit logo, its mark and wordmark as the official picture has
 * them, cut by official-mark.html beside this file over its own sky (ADR 0280 addendum of 2026-12-07, never
 * redrawn). `node packages/ui/scripts/lit-mark/desktop-art.mjs` from the repo's root, with Playwright's Chromium at
 * hand, then commit what changed. 24-bit BMPs, 328×628: twice what the welcome and finish pages show at 100%.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readPng } from "../app-icons/raster.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../../../..");
const PAGE = pathToFileURL(join(HERE, "official-mark.html")).href;
const OFFICIAL = `data:image/png;base64,${readFileSync(join(HERE, "orbit-logo-official.png")).toString("base64")}`;

/** A 24-bit BMP of an 8-bit RGBA picture (rows bottom up, each padded to 4 bytes). */
function bmp({ W, H, data }) {
  const row = Math.ceil((W * 3) / 4) * 4;
  const out = Buffer.alloc(54 + row * H);
  out.write("BM", 0);
  out.writeUInt32LE(out.length, 2);
  out.writeUInt32LE(54, 10);
  out.writeUInt32LE(40, 14);
  out.writeInt32LE(W, 18);
  out.writeInt32LE(H, 22);
  out.writeUInt16LE(1, 26);
  out.writeUInt16LE(24, 28);
  out.writeUInt32LE(row * H, 34);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const o = 54 + (H - 1 - y) * row + x * 3;
      out[o] = data[i + 2];
      out[o + 1] = data[i + 1];
      out[o + 2] = data[i];
    }
  return out;
}

const browser = await chromium.launch();
const page = await browser.newPage();
await page.addInitScript((url) => {
  window.OFFICIAL = url;
}, OFFICIAL);
// The planet r 96 a little above the middle: the orbit spans 280 of the 328, the wordmark under it as in the picture.
await page.goto(`${PAGE}?w=328&h=628&r=96&mx=161&my=264&word=1`);
await page.waitForFunction(() => window.done);
const url = await page.evaluate(() => document.getElementById("c").toDataURL("image/png"));
await browser.close();
const side = bmp(readPng(Buffer.from(url.slice(url.indexOf(",") + 1), "base64")));
for (const name of ["side.bmp", "side-done.bmp"]) {
  writeFileSync(join(ROOT, "apps/desktop/art", name), side);
  console.log(`apps/desktop/art/${name} ${Math.round(side.length / 1024)} KB`);
}
