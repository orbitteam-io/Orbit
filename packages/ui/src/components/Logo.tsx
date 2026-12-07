import { type CSSProperties, useEffect, useId, useState } from "react";
import type { SkyPair } from "../agent/engine.js";
import { cx } from "../cx";

/**
 * The lit mark's picture (`LIT_MARK`, a WebP of some 28 KB) in a chunk of its own, asked for as soon as this module
 * loads: it stays out of the scripts that run before the first screen (scripts/bundle-budget.ts), and until it comes
 * the flat mark shows in its place.
 */
let litMark: string | null = null;
const litMarkLoad: Promise<string | null> = import("../brand/lit-mark").then(
  (m) => {
    litMark = m.LIT_MARK;
    return litMark;
  },
  () => null,
);

function useLitMark(on: boolean): string | null {
  const [url, setUrl] = useState(litMark);
  useEffect(() => {
    if (!on || url) return;
    let live = true;
    void litMarkLoad.then((u) => {
      if (live && u) setUrl(u);
    });
    return () => {
      live = false;
    };
  }, [on, url]);
  return on ? url : null;
}

/**
 * Orbit's ring: a tapered ellipse (thick in front, thin behind) on a 120 grid, tilted with the planet's group.
 * The half above the planet's middle passes behind it, the half below in front.
 */
const RING = "M6 60a54 17 0 1 0 108 0a54 17 0 1 0-108 0ZM11 58.5a49 12.5 0 1 0 98 0a49 12.5 0 1 0-98 0Z";

/**
 * The Orbit mark: a planet, its ring passing behind and in front of it, and the satellite on the ring (the dot of the
 * wordmark's "i"). Shown as the official mark (`LIT_MARK`, cut from the official logo picture by
 * packages/ui/scripts/lit-mark, ADR 0280 addendum of 2026-12-07): the painted planet, its glowing red orbit and three
 * Orbis. The flat shapes under it are the mono logo's, where all three take
 * the text's color, and a workspace's, where `sky` (its pair) tints the planet.
 */
export function LogoMark({
  size,
  className,
  label,
  sky,
}: {
  size?: number;
  className?: string;
  label?: string;
  sky?: SkyPair;
}) {
  const id = `ac-logo-${useId().replace(/[^\w-]/g, "")}`;
  const litUrl = useLitMark(!sky);
  const lit = Boolean(litUrl);
  return (
    <svg
      viewBox="0 0 120 120"
      className={cx("ac-logo__mark", className)}
      style={size ? { width: size, height: size } : undefined}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <defs>
        <clipPath id={`${id}-back`}>
          <rect x="0" y="0" width="120" height="60" />
        </clipPath>
        <clipPath id={`${id}-front`}>
          <rect x="0" y="60" width="120" height="60" />
        </clipPath>
        {/* The planet gives way around the ring in front of it, and the ring around the satellite. */}
        <mask id={`${id}-planet`} maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120">
          <rect width="120" height="120" fill="#fff" />
          <g transform="rotate(-22 60 60)">
            <path
              d={RING}
              fillRule="evenodd"
              fill="#000"
              stroke="#000"
              strokeWidth="5"
              clipPath={`url(#${id}-front)`}
            />
          </g>
        </mask>
        <mask id={`${id}-ring`} maskUnits="userSpaceOnUse" x="-10" y="-10" width="140" height="140">
          <rect x="-10" y="-10" width="140" height="140" fill="#fff" />
          <circle cx="114" cy="60" r="11.5" fill="#000" />
        </mask>
      </defs>
      {litUrl ? <image className="ac-logo__lit" href={litUrl} x="-20" y="-20" width="160" height="160" /> : null}
      <g className={cx("ac-logo__flat", lit && "ac-logo__flat--under")}>
        <g transform="rotate(-22 60 60)" mask={`url(#${id}-ring)`}>
          <path className="ac-logo__ring" d={RING} fillRule="evenodd" clipPath={`url(#${id}-back)`} />
        </g>
        <circle
          className="ac-logo__body"
          cx="60"
          cy="60"
          r="29"
          mask={`url(#${id}-planet)`}
          style={sky ? { fill: sky[1] } : undefined}
        />
        <g transform="rotate(-22 60 60)">
          <g mask={`url(#${id}-ring)`}>
            <path className="ac-logo__ring" d={RING} fillRule="evenodd" clipPath={`url(#${id}-front)`} />
          </g>
          <circle className="ac-logo__sat" cx="114" cy="60" r="7.5" />
        </g>
      </g>
    </svg>
  );
}

/** The wordmark's letters: "orb", a dotless "ı" (the satellite is its dot) and "t". A brand name, never translated. */
const WORD = ["orb", "ı", "t"] as const;

export interface LogoProps {
  /** Kept from the design system this is built on: both variants draw the same Orbit logo. */
  variant?: "main" | "expanded";
  /** One-color version. */
  mono?: boolean;
  /** Font size in px; the mark scales with it. Below 18px use `LogoMark` alone. */
  size?: number;
  className?: string;
  style?: CSSProperties;
}

/** The Orbit logo: the mark + "orbit" in Geist, the dot of its "i" the mark's satellite. Accessible name "Orbit". */
export function Logo({ variant: _variant = "main", mono, size = 24, className, style }: LogoProps) {
  return (
    <span
      className={cx("ac-logo", mono && "ac-logo--mono", className)}
      style={{ fontSize: size, ...style }}
      role="img"
      aria-label="Orbit"
    >
      <LogoMark />
      <span className="ac-logo__word" aria-hidden="true">
        {WORD[0]}
        <span className="ac-logo__i">{WORD[1]}</span>
        {WORD[2]}
      </span>
    </span>
  );
}
