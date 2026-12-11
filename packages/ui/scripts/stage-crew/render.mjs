/**
 * The crew standing on the pages the server draws itself (apps/server/src/http/error-page.ts), which run no script:
 * five painted Orbis with their own digital eyes, drawn once by a browser with the apps' own painter
 * (packages/ui/src/agent/painted.ts), each at rest and blinking, so the page's styles alone can make them breathe
 * and blink. `node packages/ui/scripts/stage-crew/render.mjs` from the repo's root, with Bun and Playwright's
 * Chromium at hand, then commit what changed. Writes apps/web/public/stage/<orbi>-<frame>.webp, 320 px square.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../../../..");
const PUBLIC = join(ROOT, "apps/web/public");
const OUT = join(PUBLIC, "stage");
const SIZE = 320;

/** Who stands on the stage and how each one rests: the navigator in the middle, curious about the address. */
export const CREW = [
  ["kepler", { expression: "curious", look: [0, -0.02] }],
  ["argo", {}],
  ["nova", {}],
  ["lyra", {}],
  ["cosmo", {}],
];

const bundle = execFileSync("bun", ["build", join(HERE, "entry.ts"), "--target=browser", "--format=esm"], {
  cwd: ROOT,
  maxBuffer: 64 * 1024 * 1024,
}).toString();

const browser = await chromium.launch();
const page = await browser.newPage();
// The paintings come from the web app's public folder, as the apps load them.
await page.route("http://stage.local/**", (route) => {
  const path = new URL(route.request().url()).pathname;
  if (path === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>crew</title>" });
  if (path === "/entry.js") return route.fulfill({ contentType: "text/javascript", body: bundle });
  return route.fulfill({ contentType: "image/webp", body: readFileSync(join(PUBLIC, path)) });
});
await page.goto("http://stage.local/");
await page.addScriptTag({ url: "http://stage.local/entry.js", type: "module" });
await page.waitForFunction(() => typeof window.drawCrew === "function");
mkdirSync(OUT, { recursive: true });
for (const [name, rest] of CREW) {
  for (const [frame, pose] of [
    ["rest", rest],
    ["blink", { ...rest, expression: undefined, blink: true }],
  ]) {
    const url = await page.evaluate(([n, p, s]) => window.drawCrew(n, p, s), [name, pose, SIZE]);
    const data = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
    writeFileSync(join(OUT, `${name}-${frame}.webp`), data);
    console.log(`apps/web/public/stage/${name}-${frame}.webp ${Math.round(data.length / 1024)} KB`);
  }
}
await browser.close();
