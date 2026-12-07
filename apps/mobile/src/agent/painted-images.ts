import { EYE_FACES, type OrbiName, paintedLoaded, type Sprites, setPaintedLoader } from "@cyryx-orbit/ui/agent/painted";
import { loadData, type SkImage, Skia } from "@shopify/react-native-skia";

/**
 * The painted Orbis on the phone (ADR 0280): the web's small set of pictures (256 px wide, a body and two eyes each),
 * bundled with the app and decoded once by Skia. Until they are in, or if one fails, the drawn planet stands in, as on
 * the web. The phone always draws the small set: its faces are at most a few hundred pixels.
 */
/** Body, both eyes, then both eyes' sheets of faces (`EYE_FACES`). */
const SOURCES: Record<OrbiName, [number, number, number, number, number]> = {
  kepler: [
    require("../../assets/orbis/kepler-s.webp"),
    require("../../assets/orbis/kepler-s-eye0.webp"),
    require("../../assets/orbis/kepler-s-eye1.webp"),
    require("../../assets/orbis/kepler-s-eye0-faces.webp"),
    require("../../assets/orbis/kepler-s-eye1-faces.webp"),
  ],
  argo: [
    require("../../assets/orbis/argo-s.webp"),
    require("../../assets/orbis/argo-s-eye0.webp"),
    require("../../assets/orbis/argo-s-eye1.webp"),
    require("../../assets/orbis/argo-s-eye0-faces.webp"),
    require("../../assets/orbis/argo-s-eye1-faces.webp"),
  ],
  vega: [
    require("../../assets/orbis/vega-s.webp"),
    require("../../assets/orbis/vega-s-eye0.webp"),
    require("../../assets/orbis/vega-s-eye1.webp"),
    require("../../assets/orbis/vega-s-eye0-faces.webp"),
    require("../../assets/orbis/vega-s-eye1-faces.webp"),
  ],
  lyra: [
    require("../../assets/orbis/lyra-s.webp"),
    require("../../assets/orbis/lyra-s-eye0.webp"),
    require("../../assets/orbis/lyra-s-eye1.webp"),
    require("../../assets/orbis/lyra-s-eye0-faces.webp"),
    require("../../assets/orbis/lyra-s-eye1-faces.webp"),
  ],
  orion: [
    require("../../assets/orbis/orion-s.webp"),
    require("../../assets/orbis/orion-s-eye0.webp"),
    require("../../assets/orbis/orion-s-eye1.webp"),
    require("../../assets/orbis/orion-s-eye0-faces.webp"),
    require("../../assets/orbis/orion-s-eye1-faces.webp"),
  ],
  nova: [
    require("../../assets/orbis/nova-s.webp"),
    require("../../assets/orbis/nova-s-eye0.webp"),
    require("../../assets/orbis/nova-s-eye1.webp"),
    require("../../assets/orbis/nova-s-eye0-faces.webp"),
    require("../../assets/orbis/nova-s-eye1-faces.webp"),
  ],
  cosmo: [
    require("../../assets/orbis/cosmo-s.webp"),
    require("../../assets/orbis/cosmo-s-eye0.webp"),
    require("../../assets/orbis/cosmo-s-eye1.webp"),
    require("../../assets/orbis/cosmo-s-eye0-faces.webp"),
    require("../../assets/orbis/cosmo-s-eye1-faces.webp"),
  ],
};

const loaded = new Map<OrbiName, Sprites>();
/** Orbis whose pictures failed: they keep the drawn planet. */
const failed = new Set<OrbiName>();
let started = false;

/** Decodes every Orbi's pictures once (called at start); each face redraws as soon as its Orbi is in. */
export function loadPaintedOrbis(): void {
  if (started) return;
  started = true;
  setPaintedLoader((name) => loaded.get(name) ?? (failed.has(name) ? false : null));
  for (const name of Object.keys(SOURCES) as OrbiName[]) {
    const decode = (source: number) =>
      loadData<SkImage>(source, (data) => Skia.Image.MakeImageFromEncoded(data)).catch(() => null);
    void Promise.all(SOURCES[name].map(decode)).then(([body, eye0, eye1, faces0, faces1]) => {
      // A picture that fails keeps that Orbi's drawn planet (a sheet of faces that fails: its reactions use its open eyes).
      if (!body || !eye0 || !eye1) {
        failed.add(name);
        paintedLoaded();
        return;
      }
      const pic = (image: SkImage) => image as unknown as CanvasImageSource;
      const cellOf = (sheet: SkImage): [number, number] => [sheet.width() / EYE_FACES.length, sheet.height()];
      loaded.set(name, {
        body: pic(body),
        eyes: [pic(eye0), pic(eye1)],
        ...(faces0 && faces1
          ? {
              faces: {
                sheets: [pic(faces0), pic(faces1)] as [CanvasImageSource, CanvasImageSource],
                cells: [cellOf(faces0), cellOf(faces1)] as [[number, number], [number, number]],
              },
            }
          : {}),
      });
      paintedLoaded();
    });
  }
}
