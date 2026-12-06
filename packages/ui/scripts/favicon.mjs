// The Orbit mark as SVG files: `node packages/ui/scripts/favicon.mjs`. favicon.svg is the boot screen's picture and
// the app's logo for connectors (the tab's icon is favicon.ico, from app-icons.mjs, ADR 0179); the logo-mark files
// are the design system's.
import { writeFileSync } from "node:fs";
import { BONE, INK, markSvg, tileSvg } from "./orbit-mark.mjs";

const write = (path, svg) => {
  writeFileSync(new URL(`../../../${path}`, import.meta.url), svg);
  console.log(path, svg.length);
};
write("apps/web/public/favicon.svg", tileSvg({ title: "Orbit" }));
write("docs/design/icons/logo-mark.svg", markSvg({ title: "Orbit" }));
write("docs/design/icons/logo-mark-dark.svg", markSvg({ planet: BONE, title: "Orbit" }));
write("docs/design/icons/logo-mark-ink.svg", markSvg({ planet: INK, ring: INK, title: "Orbit" }));
write("docs/design/icons/logo-mark-paper.svg", markSvg({ planet: BONE, ring: BONE, title: "Orbit" }));
