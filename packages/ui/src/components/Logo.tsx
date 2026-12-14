import type { CSSProperties } from "react";
import type { SkyPair } from "../agent/engine.js";
import { cx } from "../cx";

/** The open O and its satellite, shared with the public wordmark. */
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
  return (
    <svg
      viewBox="0 0 100 100"
      className={cx("ac-logo__mark", className)}
      style={size ? { width: size, height: size } : undefined}
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path
        className="ac-logo__body"
        style={sky ? { fill: sky[1] } : undefined}
        d="M10.702 73.91 A46 46 0 1 1 88.393 24.663 A15.4 15.4 0 0 0 71.6 40 C68 31 59 26 50 26 A24 24 0 0 0 42 72.627 Q27 78 10.702 73.91ZM19.01 83.994 Q49 82 75.35 50.78 Q75.69 50.5 76.11 50.89 A15.4 15.4 0 0 0 95.929 52.547 A46 46 0 0 1 19.01 83.994Z"
      />
      <circle className="ac-logo__sat" cx="87" cy="40" r="10.8" />
    </svg>
  );
}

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

/** Split at the O so narrow layouts can keep just the mark. */
export function Logo({ variant: _variant = "main", mono, size = 24, className, style }: LogoProps) {
  return (
    <span
      className={cx("ac-logo", mono && "ac-logo--mono", className)}
      style={{ fontSize: size, ...style }}
      role="img"
      aria-label="Orbit"
    >
      <LogoMark />
      <svg className="ac-logo__word" aria-hidden="true" viewBox="80 0 216 112" fill="currentColor" fillRule="evenodd">
        <path d="M83 102V32H102V44Q109 29 128 31V51C110 49 103 58 103 74V102Z" />
        <path d="M135 102V6H155V40C170 20 207 30 207 67C207 101 174 115 154 94V102ZM171 48C147 48 147 86 171 86C194 86 194 48 171 48Z" />
        <path d="M216 32H236V102H216Z" />
        <circle cx="226" cy="13" r="11" />
        <path d="M253 48H243V32H253V16L273 10V32H292V48H273V77Q273 88 292 84V101C268 108 253 101 253 80Z" />
      </svg>
    </span>
  );
}
