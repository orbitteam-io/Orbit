import {
  type FamilyName,
  getOrbiStyle,
  isFamilyName,
  paintedLoaded,
  type SpriteName,
  type Sprites,
  setPaintedLoader,
} from "@cyryx-orbit/ui/agent/painted";
import { loadData, type SkImage, Skia } from "@shopify/react-native-skia";

/**
 * The painted Orbis on the phone (ADR 0280 and its addendum of 2026-12-08): the web's small set of bodies (256 px
 * wide, one per Orbi, the crew's seven and the family's fifty), bundled with the app and decoded once by Skia; the eyes
 * are drawn as light over each visor, as on the web. Until a body is in, or if it fails, the drawn planet stands in.
 */
const SOFT: Record<FamilyName, number> = {
  kepler: require("../../assets/orbis/dots/kepler-s-body.webp"),
  nova: require("../../assets/orbis/dots/nova-s-body.webp"),
  orion: require("../../assets/orbis/dots/orion-s-body.webp"),
  cosmo: require("../../assets/orbis/dots/cosmo-s-body.webp"),
  lyra: require("../../assets/orbis/dots/lyra-s-body.webp"),
  argo: require("../../assets/orbis/dots/argo-s-body.webp"),
  vega: require("../../assets/orbis/dots/vega-s-body.webp"),
  atlas: require("../../assets/orbis/dots/atlas-s-body.webp"),
  sol: require("../../assets/orbis/dots/sol-s-body.webp"),
};
const SOURCES: Record<SpriteName, number> = {
  atlas: require("../../assets/orbis/space/atlas-s-body.webp"),
  sol: require("../../assets/orbis/space/sol-s-body.webp"),
  kepler: require("../../assets/orbis/space/kepler-s-body.webp"),
  argo: require("../../assets/orbis/space/argo-s-body.webp"),
  vega: require("../../assets/orbis/space/vega-s-body.webp"),
  lyra: require("../../assets/orbis/space/lyra-s-body.webp"),
  orion: require("../../assets/orbis/space/orion-s-body.webp"),
  nova: require("../../assets/orbis/space/nova-s-body.webp"),
  cosmo: require("../../assets/orbis/space/cosmo-s-body.webp"),
  "orb-01": require("../../assets/orbis/orb-01-s.webp"),
  "orb-02": require("../../assets/orbis/orb-02-s.webp"),
  "orb-03": require("../../assets/orbis/orb-03-s.webp"),
  "orb-04": require("../../assets/orbis/orb-04-s.webp"),
  "orb-05": require("../../assets/orbis/orb-05-s.webp"),
  "orb-06": require("../../assets/orbis/orb-06-s.webp"),
  "orb-07": require("../../assets/orbis/orb-07-s.webp"),
  "orb-08": require("../../assets/orbis/orb-08-s.webp"),
  "orb-09": require("../../assets/orbis/orb-09-s.webp"),
  "orb-10": require("../../assets/orbis/orb-10-s.webp"),
  "orb-11": require("../../assets/orbis/orb-11-s.webp"),
  "orb-12": require("../../assets/orbis/orb-12-s.webp"),
  "orb-13": require("../../assets/orbis/orb-13-s.webp"),
  "orb-14": require("../../assets/orbis/orb-14-s.webp"),
  "orb-15": require("../../assets/orbis/orb-15-s.webp"),
  "orb-16": require("../../assets/orbis/orb-16-s.webp"),
  "orb-17": require("../../assets/orbis/orb-17-s.webp"),
  "orb-18": require("../../assets/orbis/orb-18-s.webp"),
  "orb-19": require("../../assets/orbis/orb-19-s.webp"),
  "orb-20": require("../../assets/orbis/orb-20-s.webp"),
  "orb-21": require("../../assets/orbis/orb-21-s.webp"),
  "orb-22": require("../../assets/orbis/orb-22-s.webp"),
  "orb-23": require("../../assets/orbis/orb-23-s.webp"),
  "orb-24": require("../../assets/orbis/orb-24-s.webp"),
  "orb-25": require("../../assets/orbis/orb-25-s.webp"),
  "orb-26": require("../../assets/orbis/orb-26-s.webp"),
  "orb-27": require("../../assets/orbis/orb-27-s.webp"),
  "orb-28": require("../../assets/orbis/orb-28-s.webp"),
  "orb-29": require("../../assets/orbis/orb-29-s.webp"),
  "orb-30": require("../../assets/orbis/orb-30-s.webp"),
  "orb-31": require("../../assets/orbis/orb-31-s.webp"),
  "orb-32": require("../../assets/orbis/orb-32-s.webp"),
  "orb-33": require("../../assets/orbis/orb-33-s.webp"),
  "orb-34": require("../../assets/orbis/orb-34-s.webp"),
  "orb-35": require("../../assets/orbis/orb-35-s.webp"),
  "orb-36": require("../../assets/orbis/orb-36-s.webp"),
  "orb-37": require("../../assets/orbis/orb-37-s.webp"),
  "orb-38": require("../../assets/orbis/orb-38-s.webp"),
  "orb-39": require("../../assets/orbis/orb-39-s.webp"),
  "orb-40": require("../../assets/orbis/orb-40-s.webp"),
  "orb-41": require("../../assets/orbis/orb-41-s.webp"),
  "orb-42": require("../../assets/orbis/orb-42-s.webp"),
  "orb-43": require("../../assets/orbis/orb-43-s.webp"),
  "orb-44": require("../../assets/orbis/orb-44-s.webp"),
  "orb-45": require("../../assets/orbis/orb-45-s.webp"),
  "orb-46": require("../../assets/orbis/orb-46-s.webp"),
  "orb-47": require("../../assets/orbis/orb-47-s.webp"),
  "orb-48": require("../../assets/orbis/orb-48-s.webp"),
  "orb-49": require("../../assets/orbis/orb-49-s.webp"),
  "orb-50": require("../../assets/orbis/orb-50-s.webp"),
};

const loaded = new Map<string, Sprites>();
/** Orbis whose pictures failed: they keep the drawn planet. */
const failed = new Set<string>();
let started = false;

/** Decodes each requested body once per style; each face redraws as soon as its Orbi is in. */
export function loadPaintedOrbis(): void {
  if (started) return;
  started = true;
  const pending = new Set<string>();
  setPaintedLoader((name) => {
    const style = isFamilyName(name) ? getOrbiStyle() : "space";
    const key = `${style}/${name}`;
    if (failed.has(key)) return false;
    if (loaded.has(key) || pending.has(key)) return loaded.get(key) ?? null;
    pending.add(key);
    const source = style === "dots" && isFamilyName(name) ? SOFT[name] : SOURCES[name];
    void loadData<SkImage>(source, (data) => Skia.Image.MakeImageFromEncoded(data))
      .catch(() => null)
      .then((body) => {
        pending.delete(key);
        if (!body) failed.add(key);
        else
          loaded.set(key, {
            body: body as unknown as CanvasImageSource,
            ...(isFamilyName(name) ? { family: name, style } : {}),
          });
        paintedLoaded();
      });
    return null;
  });
}
