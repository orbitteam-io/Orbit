import { LogoMark } from "@cyryx-orbit/ui";

/**
 * Who speaks on the pages before a workspace (sign-in, a link that opens the app, a page that waits): Orbit itself, as
 * the official mark, never an agent's face, so nobody takes it for Kepler or another Orbi before meeting them
 * (ADR 0280 addendum of 2026-12-08). `state` "writing" turns its orbit while something works; `expression` and `size`
 * keep the props of the agent face it stands in for.
 */
export function OrbitHost({
  state,
  size = "lg",
}: {
  name?: string;
  size?: "sm" | "md" | "lg";
  state?: "writing" | "sleeping" | "idle";
  expression?: string;
}) {
  const px = size === "lg" ? 44 : size === "md" ? 36 : 28;
  return (
    <span className="orbit-host" data-state={state} aria-hidden="true">
      <LogoMark size={px} />
    </span>
  );
}
