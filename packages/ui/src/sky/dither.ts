/**
 * An agent color as a surface: the tones of the agent engine (../agent/engine.js). `ditherUrl` is a smooth planet
 * surface (a lit sphere in the color's tones) as a cached data URL, the ground of role marks and app marks.
 */

import { bodySvg, bodyTones, ditherCells, drawnKey, type SkyPair } from "../agent/engine.js";
import type { AgentColor } from "../components/AgentLook";

export { ditherCells };

/** Five tones of an agent color, deep to light. */
export const ditherTones = (color: AgentColor = "sky"): string[] => bodyTones(color);

/** The body as an SVG string (`cells` × `cells`). */
export const ditherSvg = (color: AgentColor = "sky", cells = 14): string => bodySvg(color, cells);

const cache = new Map<string, string>();

/** A lit sphere in the color's tones: light up and to the left, deep at the far edge, as an SVG string. */
export function planetSvg(color: AgentColor | SkyPair = "sky"): string {
  const t = bodyTones(color);
  const at = (i: number) => t[i] ?? "#888888";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">` +
    `<defs><radialGradient id="p" cx="34%" cy="28%" r="80%">` +
    `<stop offset="0" stop-color="${at(4)}"/><stop offset=".32" stop-color="${at(3)}"/>` +
    `<stop offset=".7" stop-color="${at(1)}"/><stop offset="1" stop-color="${at(0)}"/>` +
    `</radialGradient></defs><rect width="100" height="100" fill="url(#p)"/></svg>`
  );
}

/** The color's planet surface as a data URL, cached per color (or [top, bottom] pair). `cells` is kept for callers. */
export function ditherUrl(color: AgentColor | SkyPair = "sky", _cells = 14): string {
  const key = typeof color === "string" ? drawnKey(color) : String(color);
  let url = cache.get(key);
  if (!url) {
    url = `data:image/svg+xml,${encodeURIComponent(planetSvg(color))}`;
    cache.set(key, url);
  }
  return url;
}
