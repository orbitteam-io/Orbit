import type { SkyOptions } from "./engine";

/** Where a workspace lives: on Orbit Cloud, or on a server of one's own. */
export type Hosting = "cloud" | "own";

/** The team drawn over the choice of where a workspace lives: three looks, fixed, any workspace's, not the person's. */
export const HOSTING_CAST = [
  { name: "a", look: { color: "amber", eyes: "round" } },
  { name: "b", look: { color: "sky", eyes: "round" } },
  { name: "c", look: { color: "green", eyes: "round" } },
] as const;

import { mix, parseColor, TEAM_NIGHT } from "./math";

/*
 * The team's sky (ADR 0160): deep space while they have no AI (or no server keeps them up), and space lit by a rising
 * planet's glow once they think. Drawn by the shared sky engine; the web's TeamScene, the sign-in's "Where does your
 * workspace live?" and the desktop app's first screen paint it.
 */

/** Lit space: deep navy at the top to the glow of a planet rising under the horizon. */
const DAY = ["#0b1440", "#0f1b55", "#15256c", "#1c3286", "#26429f", "#3557b8", "#4b70cf", "#6c8fe3"];
/** The same on a dark page, deeper, so the glow doesn't glare beside dark surfaces. */
const DAY_DARK = ["#070d2c", "#0a133c", "#0e1a4e", "#132462", "#1a3078", "#233e8f", "#2f4fa6", "#3f63bb"];

const isDark = (surface: string) => {
  const [r, g, b] = parseColor(surface);
  return (r + g + b) / 3 < 110;
};

/** The team sky's tones at `day` (0 dark space, 1 lit) over `surface` (deeper blues on a dark one). DOM-free. */
export const teamTones = (day: number, surface: string) =>
  TEAM_NIGHT.map((n, i) => mix(n, (isDark(surface) ? DAY_DARK : DAY)[i] ?? n, day));

/** The sky's options at `day` (0 dark space, 1 lit), drawn by the shared sky engine. */
export function teamSky(day: number, quiet = 0): SkyOptions {
  return {
    pixel: 4,
    surface: "--raised",
    light: 0,
    sprites: 0,
    palette: (surface) => teamTones(day, surface),
    base: (u, v) => {
      const sun = day * 0.2 * Math.exp(-(((u - 0.5) * 1.5) ** 2 + ((v - 1.05) * 2.4) ** 2));
      return Math.min(1, Math.max(0, v ** 0.9 * 0.9 + 0.05 * Math.sin(u * 5.2 + v * 3) + sun));
    },
    // Stars, more of them in the dark, and the orbits up on the right, away from the team and the words.
    space: {
      stars: Math.round(26 + 22 * (1 - day)),
      orbits: [70, 120],
      center: [0.82, quiet > 0 ? 0.36 : 0.3],
      meteors: day < 0.5,
      seed: 11,
    },
  };
}
