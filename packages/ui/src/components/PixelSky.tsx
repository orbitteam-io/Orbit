import { useEffect, useRef } from "react";
import { cx } from "../cx";
import { redrawSkies, type SkyOptions, startSky } from "../sky/engine";
import { glowTones, spriteTone } from "../sky/tones";
import type { AgentColor } from "./AgentLook";
import { PlanetOrbit, Starfield } from "./Starfield";

/**
 * The sky on a canvas that fills its parent (give the parent
 * `position: relative` and `overflow: hidden`). The options are read on every
 * frame, so changing them (a color, how many agents work) needs no restart.
 * With `space` in its options, the stars and orbits go over it as vectors (`Starfield`).
 * Decorative: a presentation canvas with nothing to read.
 */
export function PixelSky({ options, className }: { options: SkyOptions; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const opts = useRef(options);
  opts.current = options;
  useEffect(() => {
    const canvas = ref.current;
    return canvas ? startSky(canvas, () => opts.current) : undefined;
  }, []);
  // With reduced motion a sky only redraws when asked: new options are a reason.
  useEffect(() => redrawSkies());
  const space = options.space;
  return (
    <>
      <canvas ref={ref} className={cx("ac-sky", className)} />
      {space && (
        <Starfield
          className="ac-sky__space"
          stars={space.stars}
          orbits={space.orbits}
          center={space.center}
          meteors={space.meteors ?? false}
          seed={space.seed}
        />
      )}
    </>
  );
}

/** A soft glow rising from the surface, with a few stars and a planet whose satellite circles it (empty states). */
export function SkyGlow({
  color = "sky",
  surface = "--bg",
  bare,
  className,
}: {
  color?: AgentColor;
  /** The token of the surface the glow sits on (it fades from it). */
  surface?: string;
  /** Only the light, for an agent drawn over it. */
  bare?: boolean;
  className?: string;
}) {
  return (
    <span className={cx("ac-sky-glow", className)} aria-hidden="true">
      <PixelSky options={glowOptions(color, surface, bare)} />
      {!bare && (
        <>
          <Starfield stars={22} meteors={false} seed={3} />
          <span className="ac-sky-glow__planet">
            <PlanetOrbit size={64} color={spriteTone(color)} />
          </span>
        </>
      )}
    </span>
  );
}

export function glowOptions(color: AgentColor, surface = "--bg", bare = false): SkyOptions {
  return {
    pixel: 4,
    surface,
    seeThrough: bare,
    palette: (bg) => glowTones(color, bg),
    light: 0,
    base: (u, v, t) => {
      const dx = (u - 0.5) * 2.1;
      const dy = (v - 0.58) * 1.4;
      // Zero at the edges, so the glow meets the surface without a seam.
      const edge = Math.min(1, u * 5, (1 - u) * 5, v * 5, (1 - v) * 5);
      return edge * Math.exp(-(dx * dx + dy * dy) / 0.18) * (0.9 + 0.06 * Math.sin(t * 0.8));
    },
  };
}
