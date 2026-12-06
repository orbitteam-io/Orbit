/**
 * The lit Orbit mark's pictures, drawn by a browser from lit-mark.html beside this file: `node
 * packages/ui/scripts/lit-mark/render.mjs` from the repo's root, with Playwright's Chromium at hand, then commit what
 * changed. Writes
 *   packages/ui/scripts/app-icons/lit/sky.png    the night sky alone, 1024, behind the icons (app-icons.mjs)
 *   packages/ui/scripts/app-icons/lit/mark.png   the mark alone on nothing, 1024, its planet at (500, 530) r 205
 *   packages/ui/src/brand/lit-mark.ts           the mark for the apps' logo, a WebP data address on the 120 grid
 *                                               widened to 160 (-20..140) so its glow and flare fit
 *   apps/mobile/assets/images/logo-mark.png     the same for the phone, 480
 *   apps/web/public/logo-mark.png               the same for the web's boot screen and the emails, 320
 * The icons, favicons and the emails' logo are drawn from these by app-icons.mjs and docs/design/brand/render.mjs.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../../../..");
const PAGE = pathToFileURL(join(HERE, "lit-mark.html")).href;

function write(path, data) {
  const full = join(ROOT, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, data);
  console.log(`${path} ${Math.round(data.length / 1024)} KB`);
}

const browser = await chromium.launch();
/** The canvas drawn with `query`, as a data address of `type`. */
async function draw(query, type = "image/png", quality) {
  const page = await browser.newPage();
  await page.goto(`${PAGE}?${query}`);
  await page.waitForFunction(() => window.done);
  const url = await page.evaluate(([t, q]) => document.getElementById("c").toDataURL(t, q), [type, quality]);
  await page.close();
  return url;
}
const bytes = (url) => Buffer.from(url.slice(url.indexOf(",") + 1), "base64");

// The icons' framing: the Google Play icon's, a 1024 canvas with the planet at (500, 530) r 205.
write("packages/ui/scripts/app-icons/lit/sky.png", bytes(await draw("w=1024&h=1024&mark=0")));
write("packages/ui/scripts/app-icons/lit/mark.png", bytes(await draw("w=1024&h=1024&r=205&mx=500&my=530&bg=0")));
// The logo's: the planet r 29 at (60, 60) of the 120 grid, the canvas from -20 to 140.
const ui = (N) => `w=${N}&h=${N}&r=${(29 / 160) * N}&mx=${N / 2}&my=${N / 2}&bg=0`;
const webp = await draw(ui(320), "image/webp", 0.92);
write(
  "packages/ui/src/brand/lit-mark.ts",
  Buffer.from(
    "// Written by packages/ui/scripts/lit-mark/render.mjs: the lit Orbit mark on the 120 grid widened to 160\n" +
      "// (-20..140), for `LogoMark`.\n" +
      `export const LIT_MARK = "${webp}";\n`,
  ),
);
write("apps/mobile/assets/images/logo-mark.png", bytes(await draw(ui(480))));
write("apps/web/public/logo-mark.png", bytes(await draw(ui(320))));
await browser.close();
