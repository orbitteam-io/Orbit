/**
 * The brand's pictures that a browser draws (they set type in Geist): `node docs/design/brand/render.mjs`, with
 * Playwright's Chromium at hand. Writes
 *   apps/web/public/og.png                     the share picture, 1200×630
 *   apps/web/public/email/logo-ink.png         the emails' logo at twice its 173×36: ink, bone, and ink on a tile
 *   apps/web/public/email/logo-bone.png
 *   apps/web/public/email/logo-ink-tile.png
 * The mark's own files (icons, favicons) come from packages/ui/scripts/app-icons.mjs and favicon.mjs.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BONE, INK } from "../../../packages/ui/scripts/orbit-mark.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const geist = readFileSync(join(ROOT, "apps/web/src/fonts/geist-latin.woff2")).toString("base64");
const FONT = `@font-face{font-family:Geist;font-weight:100 900;src:url(data:font/woff2;base64,${geist}) format("woff2")}`;

/** The lit mark (packages/ui/scripts/lit-mark), its picture on the 120 grid widened to 160. */
const LIT = readFileSync(join(ROOT, "packages/ui/src/brand/lit-mark.ts"), "utf8").match(/"(data:[^"]+)"/)[1];
const SKY = readFileSync(join(ROOT, "packages/ui/scripts/app-icons/lit/sky.png")).toString("base64");
const mark = () =>
  `<svg viewBox="0 0 120 120" style="overflow:visible"><image href="${LIT}" x="-20" y="-20" width="160" height="160"/></svg>`;
/** The logo as packages/ui draws it (components.css .ac-logo): the mark, then "orbit", the dot of its "i" in the signal red. */
const logo = (ink) =>
  `<span class="logo" style="color:${ink}">${mark()}<span class="word">orb<span class="i">ı</span>t</span></span>`;
const LOGO_CSS = `
.logo{display:inline-flex;align-items:center;gap:.22em;font-family:Geist;font-weight:560;letter-spacing:-.045em;line-height:1;white-space:nowrap}
.logo svg{width:1.5em;height:1.5em;flex:none;margin:-.2em 0}
.logo .i{position:relative;display:inline-block}
.logo .i::after{content:"";position:absolute;left:50%;top:.1em;width:.17em;height:.17em;margin-left:-.085em;border-radius:50%;background:radial-gradient(circle at 35% 30%,#ffe0d4,#ff4a3a 40%,#8c1612);box-shadow:0 0 .3em rgba(255,74,58,.85)}`;

const emailLogo = (ink, tile) => `<!doctype html><meta charset="utf-8"><style>${FONT}${LOGO_CSS}
html,body{margin:0;background:transparent}
.box{width:346px;height:72px;box-sizing:border-box;display:flex;align-items:center;padding:0 14px 0 6px;font-size:44px;${tile ? "background:#ffffff;border-radius:16px" : ""}}
</style><div class="box">${logo(ink, "e")}</div>`;

const og = `<!doctype html><meta charset="utf-8"><style>${FONT}${LOGO_CSS}
html,body{margin:0}
.og{position:relative;width:1200px;height:630px;overflow:hidden;background:#0c0a14 url(data:image/png;base64,${SKY}) center/cover;color:${BONE};font-family:Geist}
.og .logo{position:absolute;left:72px;top:64px;font-size:40px}
.og h1{position:absolute;left:72px;top:206px;width:640px;margin:0;font-size:68px;line-height:1.04;font-weight:560;letter-spacing:-.04em}
.og p{position:absolute;left:72px;bottom:66px;width:600px;margin:0;font-size:26px;line-height:1.35;font-weight:400;letter-spacing:-.01em;color:#bdb7ab}
.og .planet{position:absolute;right:-6px;top:40px;width:600px;height:600px}
</style><div class="og">
<svg class="planet" viewBox="0 0 120 120" style="overflow:visible"><image href="${LIT}" x="-20" y="-20" width="160" height="160"/></svg>
${logo(BONE, "l")}
<h1>Mission control for your team and its AI agents.</h1>
<p>AI agents join the chat as teammates and ask for your approval before anything sensitive.</p>
</div>`;

const browser = await chromium.launch();
async function shot(html, width, height, path, transparent = false) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  if (!(await page.evaluate(() => document.fonts.check('560 20px "Geist"')))) throw new Error("Geist didn't load");
  await page.screenshot({ path: join(ROOT, path), omitBackground: transparent });
  await page.close();
  console.log(path);
}
await shot(og, 1200, 630, "apps/web/public/og.png");
await shot(emailLogo(INK, false), 346, 72, "apps/web/public/email/logo-ink.png", true);
await shot(emailLogo(BONE, false), 346, 72, "apps/web/public/email/logo-bone.png", true);
await shot(emailLogo(INK, true), 346, 72, "apps/web/public/email/logo-ink-tile.png", true);
await browser.close();
