/**
 * The Orbit mark's pictures, cut by a browser from the official logo picture (official-mark.html and
 * orbit-logo-official.png beside this file, ADR 0280 addendum of 2026-12-07: the mark is never redrawn): `node
 * packages/ui/scripts/lit-mark/render.mjs` from the repo's root, with Playwright's Chromium at hand, then commit what
 * changed. Writes
 *   packages/ui/scripts/app-icons/lit/sky.png    the night sky alone, 1024, behind the icons (app-icons.mjs)
 *   packages/ui/scripts/app-icons/lit/mark.png   the mark alone on nothing, 1024, its planet at (500, 530) r 205
 * The historic painted scene remains an input for optional scene artwork. App-facing marks are owned by
 * app-icons.mjs and the approved open-O source, so running this archival cutter cannot restore a retired logo.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../../../..");
const PAGE = pathToFileURL(join(HERE, "official-mark.html")).href;

function write(path, data) {
  const full = join(ROOT, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, data);
  console.log(`${path} ${Math.round(data.length / 1024)} KB`);
}

// The picture goes in as a data address: a canvas that drew a file:// picture can't be read back.
const OFFICIAL = `data:image/png;base64,${readFileSync(join(HERE, "orbit-logo-official.png")).toString("base64")}`;
const browser = await chromium.launch();
/** The canvas drawn with `query`, as a data address of `type`. */
async function draw(query, type = "image/png", quality) {
  const page = await browser.newPage();
  await page.addInitScript((url) => {
    window.OFFICIAL = url;
  }, OFFICIAL);
  await page.goto(`${PAGE}?${query}`);
  await page.waitForFunction(() => window.done);
  const url = await page.evaluate(([t, q]) => document.getElementById("c").toDataURL(t, q), [type, quality]);
  await page.close();
  return url;
}
const bytes = (url) => Buffer.from(url.slice(url.indexOf(",") + 1), "base64");

// The icons' framing: a 1024 canvas with the planet at (500, 530) r 205, where app-icons/scenes.mjs reads it.
write("packages/ui/scripts/app-icons/lit/sky.png", bytes(await draw("w=1024&h=1024&mark=0")));
write("packages/ui/scripts/app-icons/lit/mark.png", bytes(await draw("w=1024&h=1024&r=205&mx=500&my=530&bg=0")));
await browser.close();
