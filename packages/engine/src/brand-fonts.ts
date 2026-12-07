import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseTrueType, type TrueTypeFont } from "./ttf";

/**
 * Geist and Geist Mono (OFL), from packages/engine/assets/fonts. This file sits one folder under the package, as the
 * server's bundle sits one folder under the copy of `assets` beside it, so `../assets` names the same folder in both.
 */
const FILES = { regular: "Geist-Regular.ttf", bold: "Geist-Bold.ttf", mono: "GeistMono-Regular.ttf" } as const;

const fontBytes = (file: string) =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`../assets/fonts/${file}`, import.meta.url))));

/** The PDF's three faces: F1 text, F2 bold, F3 code. Italic has no file: it is F1 slanted. */
export interface BrandFonts {
  F1: TrueTypeFont;
  F2: TrueTypeFont;
  F3: TrueTypeFont;
}

/** The files as they are, for drawing SVG pictures (ADR 0196 §8); a missing one is left out. */
export function brandFontFiles(): Uint8Array[] {
  const found: Uint8Array[] = [];
  for (const file of [FILES.regular, FILES.bold, FILES.mono]) {
    try {
      found.push(fontBytes(file));
    } catch {
      // Not shipped here: resvg draws text with what it has.
    }
  }
  return found;
}

/** undefined until first asked; null when the files can't be read, and the PDF falls back to the standard fonts. */
let loaded: BrandFonts | null | undefined;

/** The faces, read once. */
export function brandFonts(): BrandFonts | null {
  if (loaded === undefined) {
    try {
      loaded = {
        F1: parseTrueType(fontBytes(FILES.regular), "Geist-Regular"),
        F2: parseTrueType(fontBytes(FILES.bold), "Geist-Bold"),
        F3: parseTrueType(fontBytes(FILES.mono), "GeistMono-Regular"),
      };
    } catch {
      loaded = null;
    }
  }
  return loaded;
}
