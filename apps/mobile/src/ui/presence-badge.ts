import { mixHex } from "@cyryx-orbit/ui/agent/engine";
import type { BadgePresence, BadgeTone } from "@cyryx-orbit/ui/presence/badge";

/**
 * The presence badge (ADR 0084) as the phone draws it (pure: no React Native import, so it is unit-tested): the web's
 * round dot (`PresenceBadge` in packages/ui) as one path per tone on an 11 unit grid (9 without the ring), cut from the
 * face by a ring in the surface's color, with a small white mark (busy: a bar; away: a clock's hands; at work: three
 * dots; waiting on you: a hole), an outline for offline and a dashed one for hidden.
 */

export type { BadgePresence };

export interface BadgePath {
  tone: BadgeTone;
  /** Vector path data on the badge's grid, nonzero fill. */
  d: string;
}

const f = (n: number) => Number(n.toFixed(3));

/** A circle as path data; `ccw` winds the other way, so it cuts a hole in a same-path circle around it. */
function circle(cx: number, cy: number, r: number, ccw = false): string {
  const s = ccw ? 0 : 1;
  return `M${f(cx - r)} ${f(cy)}a${f(r)} ${f(r)} 0 1 ${s} ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 ${s} ${f(-2 * r)} 0z`;
}

/** A piece of a ring between radii `r0` and `r1`, from angle `a0` to `a1` (radians, clockwise from the right). */
function arcBand(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number): string {
  const at = (r: number, a: number) => `${f(cx + r * Math.cos(a))} ${f(cy + r * Math.sin(a))}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M${at(r1, a0)}A${f(r1)} ${f(r1)} 0 ${large} 1 ${at(r1, a1)}L${at(r0, a1)}A${f(r0)} ${f(r0)} 0 ${large} 0 ${at(r0, a0)}z`;
}

/** The badge's paths, bottom first; `size` is its side in grid units (11 with the ring, 9 without). */
export function badgePaths(presence: BadgePresence, ring = true): { size: number; paths: BadgePath[] } {
  const size = ring ? 11 : 9;
  const c = size / 2;
  const r = ring ? 4.25 : 4.5;
  const paths: BadgePath[] = [];
  if (ring) paths.push({ tone: "ring", d: circle(c, c, c) });
  if (presence === "offline") {
    paths.push({ tone: "base", d: circle(c, c, r) + circle(c, c, r - 1.2, true) });
  } else if (presence === "hidden") {
    const n = 8;
    let d = "";
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2;
      d += arcBand(c, c, r - 1.2, r, a0, a0 + (Math.PI * 2) / n - 0.36);
    }
    paths.push({ tone: "base", d });
  } else if (presence === "waiting") {
    paths.push({ tone: "base", d: circle(c, c, r) + circle(c, c, 1.4, true) });
  } else {
    paths.push({ tone: "base", d: circle(c, c, r) });
  }
  // The marks, centred like the web's on its 11 grid.
  const o = c - 5.5;
  if (presence === "busy") {
    paths.push({
      tone: "mark",
      d: `M${f(o + 3.9)} ${f(o + 4.85)}h3.2a0.65 0.65 0 0 1 0 1.3h-3.2a0.65 0.65 0 0 1 0-1.3z`,
    });
  } else if (presence === "away") {
    paths.push({ tone: "mark", d: `M${f(o + 4.85)} ${f(o + 3.4)}h1.3v2.45h1.6v1.3h-2.9z` });
  } else if (presence === "working") {
    paths.push({ tone: "mark", d: [3.6, 5.5, 7.4].map((x) => circle(o + x, c, 0.7)).join("") });
  }
  return { size, paths };
}

/**
 * The badge's color per presence, light and dark theme (the approved design's: green, red, amber, a faint gray). An
 * agent at work wears the agents' blue (`palette.ts` `agent`), one waiting on you the amber of what waits on you.
 */
const TONES: Record<BadgePresence, readonly [light: string, dark: string]> = {
  online: ["#2f9e5b", "#46c47a"],
  busy: ["#d92d20", "#ff6961"],
  away: ["#c98a00", "#f2b04a"],
  out: ["#0a6f9e", "#5cc4ea"],
  offline: ["#8a8a8f", "#77776f"],
  hidden: ["#8a8a8f", "#77776f"],
  working: ["#2453cc", "#7fa8ff"],
  waiting: ["#c98a00", "#f2b04a"],
};

/** Each tone's fill: the dot, its lighter and deeper shades, the white mark, the ring. */
export function badgeFills(presence: BadgePresence, dark: boolean, ring: string): Record<BadgeTone, string> {
  const base = TONES[presence][dark ? 1 : 0];
  return {
    base,
    light: mixHex(base, "#ffffff", 0.4),
    deep: mixHex(base, "#000000", 0.25),
    mark: "#ffffff",
    ring,
  };
}

/**
 * Points per cell beside an avatar of `avatar` points: small faces (a header's pill) 0.9, list rows 1.1 (about 12
 * points with the ring), big profile faces 1.6.
 */
export function badgeCell(avatar: number): number {
  if (avatar <= 32) return 0.9;
  if (avatar <= 56) return 1.1;
  return 1.6;
}

/** How far the badge hangs past the avatar's corner, in points (the ring overlaps the edge). */
export const badgeOverhang = (cell: number) => Math.round(cell * 2.5);
