import { type CSSProperties, useId } from "react";
import { cx } from "../cx";

/**
 * Space behind a surface: stars that twinkle and drift slowly, now and then a shooting star, and, when asked, orbits
 * around a point with a satellite on each. An SVG that fills its parent (give the parent `position: relative` and
 * `overflow: hidden`), drawn in the text color (`currentColor`), so it follows the theme. Every move is a CSS
 * animation on the compositor; under prefers-reduced-motion the field stands still. Decorative.
 */
export interface StarfieldProps {
  /** How many stars (default 70). The same count always draws the same sky. */
  stars?: number;
  /** Orbits around `center`: their half widths in the field's units (1000 across), outermost last. */
  orbits?: readonly number[];
  /** The orbits' center, as shares of the field's width and height (default the right third, near the top). */
  center?: readonly [number, number];
  /** A shooting star every so often (default on). */
  meteors?: boolean;
  /** Seed for the stars' places (default 7). */
  seed?: number;
  className?: string;
  style?: CSSProperties;
}

/** The field's units: 1000 by 600, cut to the box (`slice`). */
const W = 1000;
const H = 600;
/** The orbits' flattening (height over width) and tilt, the logo's. */
const FLAT = 0.3;
const TILT = -22;

/** A small, fixed random sequence (mulberry32), so a sky is the same on every render and every machine. */
export function starRandom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Star {
  x: number;
  y: number;
  r: number;
  /** Base brightness, 0..1. */
  o: number;
  /** Twinkle period and offset, seconds; 0 for a star that holds still. */
  twinkle: number;
  delay: number;
}

/** The stars of a field: most small and faint, a few bright ones that twinkle. */
export function starsOf(count: number, seed = 7): Star[] {
  const rnd = starRandom(seed);
  return Array.from({ length: count }, () => {
    const bright = rnd() < 0.12;
    return {
      x: Math.round(rnd() * W * 10) / 10,
      y: Math.round(rnd() * H * 10) / 10,
      r: bright ? 1.6 + rnd() * 0.8 : 0.6 + rnd() * 0.7,
      o: bright ? 0.75 + rnd() * 0.25 : 0.2 + rnd() * 0.35,
      twinkle: bright || rnd() < 0.3 ? 2.4 + rnd() * 4 : 0,
      delay: -Math.round(rnd() * 60) / 10,
    };
  });
}

export function Starfield({
  stars = 70,
  orbits = [],
  center = [0.78, 0.3],
  meteors = true,
  seed = 7,
  className,
  style,
}: StarfieldProps) {
  const field = starsOf(stars, seed);
  const cx0 = center[0] * W;
  const cy0 = center[1] * H;
  return (
    <svg
      className={cx("ac-stars", className)}
      style={style}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <g className="ac-stars__drift">
        {field.map((s, i) => (
          <circle
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed field, drawn in the same order every time
            key={i}
            className={s.twinkle ? "ac-stars__star ac-stars__star--twinkle" : "ac-stars__star"}
            cx={s.x}
            cy={s.y}
            r={s.r}
            opacity={s.o}
            style={
              s.twinkle ? ({ "--tw": `${s.twinkle}s`, animationDelay: `${s.delay}s` } as CSSProperties) : undefined
            }
          />
        ))}
      </g>
      {orbits.length > 0 && (
        <g transform={`translate(${cx0} ${cy0}) rotate(${TILT})`}>
          {orbits.map((rx, i) => {
            const turn = 38 + i * 22;
            const timing = { "--turn": `${turn}s`, animationDelay: `${-((i * 0.37) % 1) * turn}s` } as CSSProperties;
            return (
              <g key={rx}>
                <ellipse className="ac-stars__orbit" rx={rx} ry={rx * FLAT} />
                <g transform={`scale(1 ${FLAT})`}>
                  <g className="ac-stars__spin" style={timing}>
                    <g transform={`translate(${rx} 0)`}>
                      <g className="ac-stars__unspin" style={timing}>
                        <ellipse className="ac-stars__moon" rx={i === 0 ? 5 : 3.5} ry={(i === 0 ? 5 : 3.5) / FLAT} />
                      </g>
                    </g>
                  </g>
                </g>
              </g>
            );
          })}
        </g>
      )}
      {meteors && (
        <g className="ac-stars__meteors">
          <line className="ac-stars__meteor" x1="0" y1="0" x2="90" y2="0" style={{ "--at": "0s" } as CSSProperties} />
          <line
            className="ac-stars__meteor ac-stars__meteor--b"
            x1="0"
            y1="0"
            x2="70"
            y2="0"
            style={{ "--at": "-9s" } as CSSProperties}
          />
        </g>
      )}
    </svg>
  );
}

/**
 * A planet with its ring and a satellite riding it: the empty states' and the glow's scene. `color` is the planet's
 * fill (any CSS color); the ring and the satellite take the text color. Under reduced motion the satellite stands.
 */
export function PlanetOrbit({ size = 72, color, className }: { size?: number; color?: string; className?: string }) {
  const id = `ac-po-${useId().replace(/[^\w-]/g, "")}`;
  const rx = 44;
  const flat = 0.28;
  // The satellite, drawn twice: whole behind the planet, then again in front of it clipped to the ring's lower half.
  const moon = (
    <g transform={`scale(1 ${flat})`}>
      <g className="ac-planet-orbit__spin">
        <g transform={`translate(${rx} 0)`}>
          <g className="ac-planet-orbit__unspin">
            <ellipse className="ac-planet-orbit__moon" rx="4.5" ry={4.5 / flat} />
          </g>
        </g>
      </g>
    </g>
  );
  return (
    <svg
      className={cx("ac-planet-orbit", className)}
      viewBox="-50 -50 100 100"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      style={color ? ({ "--planet": color } as CSSProperties) : undefined}
    >
      <defs>
        <clipPath id={id}>
          <rect x="-60" y="0" width="120" height="60" />
        </clipPath>
      </defs>
      <g transform={`rotate(${TILT})`}>
        <path className="ac-planet-orbit__ring" d={`M${-rx} 0a${rx} ${rx * flat} 0 0 1 ${rx * 2} 0`} />
        {moon}
      </g>
      <circle className="ac-planet-orbit__body" r="19" />
      <circle className="ac-planet-orbit__shine" cx="-6" cy="-7" r="6" />
      <g transform={`rotate(${TILT})`}>
        <path className="ac-planet-orbit__ring" d={`M${rx} 0a${rx} ${rx * flat} 0 0 1 ${-rx * 2} 0`} />
        <g clipPath={`url(#${id})`}>{moon}</g>
      </g>
    </svg>
  );
}
