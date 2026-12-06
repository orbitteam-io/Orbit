/**
 * Puts the background of the macOS .dmg's window in place (tauri.macos.conf.json `bundle.macOS.dmg`): Orbit's space,
 * its wordmark, a glass panel under the two icons and an orbit from the app to Applications that ends on the mark's
 * red moon. Drawn once from the brand's own source (`art/`) and copied by CI before `tauri build` on macOS
 * (`bun apps/desktop/scripts/dmg-art.ts`).
 *
 * The window is 660×400 points, the app at (180, 170) and Applications at (480, 170). Finder draws the icons and
 * their names over the picture: the panel under them is a mid violet, where both its black and white names read. No
 * text but the wordmark, so it suits any language the Mac is in.
 *
 * Outputs (ignored by git): src-tauri/dmg/background.png (660×400) and background@2x.png (1320×800), joined on
 * macOS into src-tauri/dmg/background.tiff (both sizes in one file, for Retina and non-Retina screens).
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "src-tauri", "dmg");
mkdirSync(dir, { recursive: true });
const one = join(dir, "background.png");
const two = join(dir, "background@2x.png");
copyFileSync(join(root, "art", "background.png"), one);
copyFileSync(join(root, "art", "background@2x.png"), two);
if (process.platform === "darwin") {
  // One TIFF with both sizes: Finder picks the one the screen needs.
  const tiff = spawnSync("tiffutil", ["-cathidpicheck", one, two, "-out", join(dir, "background.tiff")], {
    stdio: "inherit",
  });
  if (tiff.status !== 0) throw new Error("tiffutil could not join the .dmg backgrounds");
  console.log("dmg art: background.png, background@2x.png and background.tiff written");
} else {
  console.log("dmg art: background.png and background@2x.png written (the .tiff is joined on macOS)");
}
