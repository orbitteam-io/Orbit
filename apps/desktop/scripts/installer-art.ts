/**
 * Puts the Windows installer's pictures (src-tauri/installer/installer.nsi, tauri.windows.conf.json) in place. They
 * are drawn once from Orbit's official mark and its space (`art/`, rendered from the brand's own source, never
 * redrawn here) and copied before `tauri build` on Windows (`bun apps/desktop/scripts/installer-art.ts`).
 *
 * Outputs (ignored by git), 24-bit BMPs at twice the size Windows shows them at 100% (the installer scales them
 * to its controls, so they stay sharp at 150% and 200%):
 *   src-tauri/installer/side.bmp       328×628  the welcome page's side (164×314)
 *   src-tauri/installer/side-done.bmp  328×628  the finish page's side
 *   src-tauri/installer/header.bmp     300×114  the header of the pages between (150×57)
 */
import { copyFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "src-tauri", "installer");
mkdirSync(dir, { recursive: true });
for (const name of ["side.bmp", "side-done.bmp", "header.bmp"]) copyFileSync(join(root, "art", name), join(dir, name));
console.log("installer art: side.bmp, side-done.bmp and header.bmp written");
