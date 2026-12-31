/**
 * Every app icon file (ADR 0179): `node packages/ui/scripts/app-icons.mjs` from the repo's root, then commit what
 * changed. The first id is the approved open-O mark the apps ship with; the others are agent scenes a person may pick
 * on their device. Change the versioned brand source here or a scene in app-icons/scenes.mjs and run this again.
 *
 * - Phone (apps/mobile/assets/app-icons/<id>/): iOS 1024 in light, dark and tinted; Android's front, back and
 *   one-color layers (1024 for the icon the phone ships with, `PHONE_APP_ICON_ID`, which Expo scales; 432, Android's
 *   largest, for the others, which the app-icons plugin copies as they are) and, for the others, the 192 icon of
 *   Android before 8; the picker's previews.
 * - Desktop: nothing here. Its build draws its own from the same scenes (apps/desktop/scripts/icons.ts: the bundle's
 *   master and each icon's Dock and window pictures), as its icons folder is never committed.
 * - Web (apps/web/public/): favicon.ico, favicon.svg (the logo other apps show), apple-touch-icon.png, icon-512.png and the web app manifest's icon-192.png
 *   and icon-maskable-512.png (ADR 0249), app-icons/<id>.ico/.png for the
 *   pick (the tab's icon and the picker's preview), and app-icons/night-sky.png, the Night's sky without its agent,
 *   on which the web draws a workspace's agent picked as the icon.
 * - The mark's other files, from the shipped icon: the apps' in-product marks, the phone's splash and notification
 *   icon (apps/mobile/assets/images/), the web's push badge and the emails' mark (apps/web/public/), and the mark on
 *   the agents' dock (apps/server/runner/assets/desktop-mark.png and its base64 text).
 * - The skies of the icons a person makes on their phone (apps/mobile/assets/app-icons/made/<sky>.png, and
 *   <sky>-peek.png behind the leaning agent), on which
 *   its picker draws the agent; those icons' own files are drawn when the app is built (app-icons/made-files.mjs).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gray, ico, picture, png, readPng, render, resize } from "./app-icons/raster.mjs";
import {
  APP_ICON_IDS,
  backLayers,
  frontLayers,
  MADE_COLORS,
  MADE_LOOKS,
  MADE_POSES,
  MADE_SKIES,
  madeScene,
  monoLayers,
  PHONE_APP_ICON_ID,
  SCENES,
  tiled,
} from "./app-icons/scenes.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const BRAND_SOURCE = readPng(readFileSync(join(ROOT, "packages/ui/scripts/app-icons/orbit-brand.png")));
const BRAND = render(1024, [
  picture(BRAND_SOURCE, (x, y) => [(x * BRAND_SOURCE.W) / 1024, (y * BRAND_SOURCE.H) / 1024]),
]);
const BRAND_SVG = readFileSync(join(ROOT, "packages/ui/scripts/app-icons/orbit-brand.svg"));

/** The approved open-O mark without its navy field, for adaptive and one-colour system surfaces. */
function brandMark(image, monochrome = false) {
  const px = new Float32Array(image.px.length);
  for (let i = 0; i < image.px.length; i += 4) {
    const red = image.px[i];
    const green = image.px[i + 1];
    const blue = image.px[i + 2];
    const alpha = Math.min(1, Math.max(Math.abs(red - 17), Math.abs(green - 25), Math.abs(blue - 51)) / 128);
    const pixel = i / 4;
    const coral = Math.hypot((pixel % image.N) / image.N - 0.79, Math.floor(pixel / image.N) / image.N - 0.42) < 0.095;
    px[i] = (monochrome || !coral ? 250 : 255) * alpha;
    px[i + 1] = (monochrome || !coral ? 252 : 89) * alpha;
    px[i + 2] = (monochrome || !coral ? 255 : 76) * alpha;
    px[i + 3] = alpha;
  }
  return { N: image.N, px };
}

function navy(size) {
  const px = new Float32Array(size * size * 4);
  for (let i = 0; i < px.length; i += 4) {
    px[i] = 17;
    px[i + 1] = 25;
    px[i + 2] = 51;
    px[i + 3] = 1;
  }
  return { N: size, px };
}
function write(path, data) {
  if (path.startsWith("apps/mobile/")) return;
  const full = join(ROOT, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, data);
  console.log(`${path} ${Math.round(data.length / 1024)} KB`);
}

/** Android's layers are 108 dp and the launcher shows the middle 72: the 1024 scene fills the middle two thirds. */
const android = (N) => ({ k: 1536 / N, ox: -256, oy: -256 });
for (const id of APP_ICON_IDS) {
  const scene = SCENES[id];
  // The web and the desktop ship the first; the phone ships its own.
  const shipped = id === APP_ICON_IDS[0];
  const phoneShipped = id === PHONE_APP_ICON_ID;
  const sceneLight = render(1024, scene.light());
  const sceneDark = render(1024, scene.dark());
  const sceneTile = render(1024, tiled(scene.light()));
  // The first id remains the stable preference id, while its default artwork follows the public Orbit identity.
  const light = shipped ? resize(BRAND, 1024) : sceneLight;
  const dark = shipped ? light : sceneDark;
  const tile = shipped ? light : sceneTile;
  // The lit mark drawn 8 times larger and scaled down, so its light and glow average out instead of aliasing.
  const small = (N) => png(resize(shipped ? BRAND : render(N * 8, scene.favicon(N), { k: 1 / 8 }), N));
  const fav16 = small(16);
  const fav32 = small(32);
  const favicon = ico([
    { size: 16, png: fav16 },
    { size: 32, png: fav32 },
    { size: 48, png: png(resize(tile, 48)) },
  ]);

  const phone = `apps/mobile/assets/app-icons/${id}`;
  write(`${phone}/ios.png`, png(light, { opaque: true }));
  write(`${phone}/ios-dark.png`, png(dark, { opaque: true }));
  write(`${phone}/ios-tinted.png`, png(shipped ? brandMark(dark, true) : gray(dark)));
  const AN = phoneShipped ? 1024 : 432;
  write(
    `${phone}/android-foreground.png`,
    png(phoneShipped ? resize(brandMark(BRAND), AN) : render(AN, frontLayers(scene.light()), android(AN))),
  );
  write(
    `${phone}/android-background.png`,
    png(phoneShipped ? navy(AN) : render(AN, backLayers(scene.light()), android(AN)), { opaque: true }),
  );
  write(
    `${phone}/android-monochrome.png`,
    png(phoneShipped ? resize(brandMark(BRAND, true), AN) : render(AN, monoLayers(scene.light()), android(AN))),
  );
  if (!phoneShipped) write(`${phone}/android-legacy.png`, png(resize(tile, 192)));
  write(`${phone}/preview.png`, png(resize(light, 180), { opaque: true }));
  write(`${phone}/preview-dark.png`, png(resize(dark, 180), { opaque: true }));

  write(`apps/web/public/app-icons/${id}.ico`, favicon);
  write(`apps/web/public/app-icons/${id}.png`, png(resize(light, 160), { opaque: true }));

  if (shipped) {
    // The Night's sky without its agent: the web draws a workspace's agent on it (apps/web/src/lib/agent-app-icon.ts).
    const sky = backLayers(scene.light());
    write("apps/web/public/app-icons/night-sky.png", png(render(512, sky, { k: 2 }), { opaque: true }));
    write("apps/web/public/favicon.ico", favicon);
    // The same vector source as the public identity, so connector and browser surfaces cannot drift from it.
    write("apps/web/public/favicon.svg", BRAND_SVG);
    write("apps/web/public/apple-touch-icon.png", png(resize(light, 180), { opaque: true }));
    write("apps/web/public/icon-512.png", png(resize(light, 512), { opaque: true }));
    // The web app manifest's other two: the same at 192, and the maskable one, Android's back and front layers as one.
    write("apps/web/public/icon-192.png", png(resize(light, 192), { opaque: true }));
    // The mark's other files: on its tile where the background isn't ours (the phone's splash, a notification's
    // picture, the agents' dock), and in one color where the system tints it (Android's status bar, a push's badge).
    write("apps/web/public/logo-mark.png", png(resize(BRAND, 512), { opaque: true }));
    write("apps/mobile/assets/images/logo-mark.png", png(resize(BRAND, 480), { opaque: true }));
    write("apps/mobile/assets/images/splash-icon.png", png(resize(BRAND, 512), { opaque: true }));
    write("apps/web/public/email/mark.png", png(resize(tile, 104)));
    write("apps/web/public/email/avatar.png", png(resize(tile, 176)));
    write("apps/server/runner/assets/desktop-mark.png", fav32);
    write("apps/server/runner/assets/desktop-mark.png.b64", Buffer.from(fav32.toString("base64")));
    const badge = png(resize(brandMark(BRAND, true), 96));
    write("apps/mobile/assets/images/notification-icon.png", badge);
    write("apps/web/public/push-badge.png", badge);
    write("apps/web/public/icon-maskable-512.png", png(resize(BRAND, 512), { opaque: true }));
    for (const size of [16, 32, 48, 128])
      write(`apps/extension/public/icons/${size}.png`, png(resize(BRAND, size), { opaque: true }));
    write("apps/extension/public/icons/mark.png", png(resize(BRAND, 96), { opaque: true }));
    write(
      "packages/ui/src/brand/lit-mark.ts",
      Buffer.from(
        "// Generated by packages/ui/scripts/app-icons.mjs from the approved Orbit launch identity.\n" +
          `export const LIT_MARK =\n  "data:image/svg+xml;base64,${BRAND_SVG.toString("base64")}";\n`,
      ),
    );
  }
}

for (const pose of MADE_POSES)
  for (const sky of MADE_SKIES) {
    const back = backLayers(madeScene({ sky, color: MADE_COLORS[0], look: MADE_LOOKS[0], pose }));
    const name = pose === "peek" ? `${sky}-peek` : sky;
    write(`apps/mobile/assets/app-icons/made/${name}.png`, png(render(360, back, { k: 1024 / 360 }), { opaque: true }));
  }
