/**
 * Which painted Orbi an agent of a colour is (ADR 0280), with no picture or canvas: the app's paintings
 * (`painted.ts`) and the emails' (ADR 0069) pick the same one.
 */
import { hexToHsv, isHexColor } from "./engine.js";

export type OrbiName = "kepler" | "argo" | "vega" | "lyra" | "orion" | "nova" | "cosmo";

/** The painting for each preset color: the colors people already picked keep their feel. */
const OF_COLOR: Record<string, OrbiName> = {
  teal: "kepler",
  sky: "argo",
  violet: "vega",
  green: "lyra",
  indigo: "orion",
  rose: "nova",
  amber: "nova",
  graphite: "cosmo",
};

/** The painting nearest a custom color, by hue (grey for an unsaturated one). */
const HUES: [number, OrbiName][] = [
  [0, "nova"],
  [170, "lyra"],
  [188, "kepler"],
  [220, "argo"],
  [250, "orion"],
  [285, "vega"],
  [330, "nova"],
  [360, "nova"],
];

/** Which painted Orbi an agent of this color is. */
export function orbiOf(color?: string | readonly [string, string]): OrbiName {
  if (!color || typeof color !== "string") return "argo";
  const preset = OF_COLOR[color];
  if (preset) return preset;
  if (!isHexColor(color)) return "argo";
  const [h, s, v] = hexToHsv(color);
  if (s < 0.18 || v < 0.2) return "cosmo";
  let best: OrbiName = "argo";
  let gap = 999;
  for (const [hue, name] of HUES) {
    const d = Math.abs(h - hue);
    if (d < gap) {
      gap = d;
      best = name;
    }
  }
  return best;
}
