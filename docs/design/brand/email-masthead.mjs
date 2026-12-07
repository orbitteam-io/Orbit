/**
 * The emails' brand pictures, cut from the official artwork in `official/` beside this file (the Orbit header and
 * icon as published, never redrawn): `node docs/design/brand/email-masthead.mjs` from the repo's root, with
 * Playwright's Chromium at hand, then commit what changed. Writes
 *   apps/web/public/email/masthead-v2.jpg   550×220 shown, drawn at twice that: the header's planet, ring, satellite
 *                                           wordmark and tagline, as the header shows them
 *   apps/web/public/email/icon-v3.png       32×32 shown, drawn at twice that: the apps' icon on its tile, for the
 *                                           footer (apps/web/public/email/avatar.png, from app-icons.mjs)
 *   apps/web/public/email/crown-v4.jpg      550×184 shown, drawn at twice that: the card's crown, the official
 *                                           mark's sky and the mark with the wordmark centred on it, as the app's
 *                                           logo sets them (packages/ui/scripts/lit-mark cuts both from the official
 *                                           logo picture, ADR 0280 addendum of 2026-12-07)
 * A changed picture gets a new file name: Gmail's image proxy caches by name.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "../../..");
const dataUrl = (file, type) => `data:${type};base64,${readFileSync(join(HERE, "official", file)).toString("base64")}`;

/** The masthead as shown, in px, and the header's part it shows (in the 4096×2304 header's own pixels). */
const MAST = { width: 550, height: 220, crop: { x: 0, y: 250, width: 4096, height: 1638 } };
const SCALE = 2;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent("<canvas id=c></canvas>");
/** `src` drawn whole or in part into a `w`×`h` canvas, read back as `type`. */
async function draw(src, w, h, crop, type, quality) {
  return page.evaluate(
    async ([src, w, h, crop, type, quality]) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const c = document.getElementById("c");
      c.width = w;
      c.height = h;
      const g = c.getContext("2d");
      g.imageSmoothingQuality = "high";
      const k = crop ?? { x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight };
      g.drawImage(img, k.x, k.y, k.width, k.height, 0, 0, w, h);
      return c.toDataURL(type, quality);
    },
    [src, w, h, crop, type, quality],
  );
}
const write = (path, url) => {
  writeFileSync(join(ROOT, path), Buffer.from(url.slice(url.indexOf(",") + 1), "base64"));
  console.log(path);
};

const header = dataUrl("orbit-header-v2.jpg", "image/jpeg");
write(
  "apps/web/public/email/masthead-v2.jpg",
  await draw(header, MAST.width * SCALE, MAST.height * SCALE, MAST.crop, "image/jpeg", 0.88),
);
// The crown: the official mark's own sky, then the logo's lockup centred on it, the mark as the apps draw it.
const LIT = new URL("../../../packages/ui/scripts/lit-mark/official-mark.html", import.meta.url).href;
const OFFICIAL = `data:image/png;base64,${readFileSync(join(ROOT, "packages/ui/scripts/lit-mark/orbit-logo-official.png")).toString("base64")}`;
const CROWN = { width: 550, height: 184 };
const geist = readFileSync(join(ROOT, "apps/web/src/fonts/geist-latin.woff2")).toString("base64");
async function lit(query) {
  const p = await browser.newPage();
  // A data address: a canvas that drew a file:// picture can't be read back.
  await p.addInitScript((url) => {
    window.OFFICIAL = url;
  }, OFFICIAL);
  await p.goto(`${LIT}?${query}`);
  await p.waitForFunction(() => window.done);
  const url = await p.evaluate(() => document.getElementById("c").toDataURL("image/png"));
  await p.close();
  return url;
}
{
  const [w, h] = [CROWN.width * SCALE, CROWN.height * SCALE];
  const sky = await lit(`w=${w}&h=${h}&mark=0`);
  const N = 320;
  const mark = await lit(`w=${N}&h=${N}&r=${(29 / 160) * N}&mx=${N / 2}&my=${N / 2}&bg=0`);
  const crown = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
  await crown.setContent(`<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,${geist}) format("woff2")}
html,body{margin:0}
.c{position:relative;width:${w}px;height:${h}px;overflow:hidden;background:#060c18 url(${sky}) 0 0/100% 100%;display:flex;align-items:center;justify-content:center}
.c::before{content:"";position:absolute;inset:0;background:radial-gradient(42% 60% at 50% 52%,rgba(255,90,70,.16),rgba(255,90,70,0) 70%),radial-gradient(90% 120% at 50% 50%,rgba(0,0,0,0) 55%,rgba(0,0,0,.45) 100%)}
.logo{position:relative;display:inline-flex;align-items:center;gap:.16em;font-family:Geist;font-weight:560;letter-spacing:-.045em;line-height:1;color:#f4f1ea;font-size:${60 * SCALE}px;transform:translateX(-.12em)}
.logo img{width:2.5em;height:2.5em;margin:-.6em -.62em -.6em -.5em}
.word{text-shadow:0 0 .25em rgba(244,241,234,.2),0 .06em .2em rgba(0,0,0,.6)}
.i{position:relative;display:inline-block}
.i::after{content:"";position:absolute;left:50%;top:.1em;width:.17em;height:.17em;margin-left:-.085em;border-radius:50%;background:radial-gradient(circle at 35% 30%,#ffe0d4,#ff4a3a 40%,#8c1612);box-shadow:0 0 .3em rgba(255,74,58,.85)}
</style><div class="c"><span class="logo"><img src="${mark}"><span class="word">orb<span class="i">ı</span>t</span></span></div>`);
  await crown.evaluate(() => document.fonts.ready);
  if (!(await crown.evaluate(() => document.fonts.check('560 20px "Geist"')))) throw new Error("Geist didn't load");
  writeFileSync(join(ROOT, "apps/web/public/email/crown-v4.jpg"), await crown.screenshot({ type: "jpeg", quality: 88 }));
  console.log("apps/web/public/email/crown-v4.jpg");
  await crown.close();
}
const avatar = `data:image/png;base64,${readFileSync(join(ROOT, "apps/web/public/email/avatar.png")).toString("base64")}`;
write("apps/web/public/email/icon-v3.png", await draw(avatar, 64, 64, null, "image/png"));
await browser.close();
