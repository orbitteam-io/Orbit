// The flat Orbit mark as SVG files for the design system: `node packages/ui/scripts/favicon.mjs`. The app's own
// favicon.svg, the logo for connectors, is the official mark's tile written by app-icons.mjs (ADR 0280 addendum).
import { writeFileSync } from "node:fs";
import { BONE, INK, markSvg } from "./orbit-mark.mjs";

const write = (path, svg) => {
  writeFileSync(new URL(`../../../${path}`, import.meta.url), svg);
  console.log(path, svg.length);
};
write("docs/design/icons/logo-mark.svg", markSvg({ title: "Orbit" }));
write("docs/design/icons/logo-mark-dark.svg", markSvg({ planet: BONE, title: "Orbit" }));
write("docs/design/icons/logo-mark-ink.svg", markSvg({ planet: INK, ring: INK, title: "Orbit" }));
write("docs/design/icons/logo-mark-paper.svg", markSvg({ planet: BONE, ring: BONE, title: "Orbit" }));
