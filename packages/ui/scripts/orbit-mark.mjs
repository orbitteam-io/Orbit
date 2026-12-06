/**
 * The Orbit mark as a standalone SVG (packages/ui's `LogoMark` without React): the planet, its tapered ring passing
 * behind and in front of it, and the satellite on the ring. The files that carry the mark outside the app are
 * written from here (favicon.mjs), so they stay the same drawing.
 */
export const RING = "M6 60a54 17 0 1 0 108 0a54 17 0 1 0-108 0ZM11 58.5a49 12.5 0 1 0 98 0a49 12.5 0 1 0-98 0Z";
export const INK = "#1b1917";
export const BONE = "#f4f1ea";
export const SIGNAL = "#e5322d";
export const GRAPHITE = "#12110f";

/** The mark's shapes on its 120 grid, ids prefixed with `id` so several fit in one document. */
export function markShapes({ planet = INK, ring = SIGNAL, id = "o" } = {}) {
  return (
    `<defs><clipPath id="${id}b"><rect width="120" height="60"/></clipPath>` +
    `<clipPath id="${id}f"><rect y="60" width="120" height="60"/></clipPath>` +
    `<mask id="${id}p" maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120"><rect width="120" height="120" fill="#fff"/>` +
    `<g transform="rotate(-22 60 60)"><path d="${RING}" fill-rule="evenodd" fill="#000" stroke="#000" stroke-width="5" clip-path="url(#${id}f)"/></g></mask>` +
    `<mask id="${id}r" maskUnits="userSpaceOnUse" x="-10" y="-10" width="140" height="140"><rect x="-10" y="-10" width="140" height="140" fill="#fff"/>` +
    `<circle cx="114" cy="60" r="11.5" fill="#000"/></mask></defs>` +
    `<g transform="rotate(-22 60 60)" mask="url(#${id}r)"><path d="${RING}" fill-rule="evenodd" fill="${ring}" clip-path="url(#${id}b)"/></g>` +
    `<circle cx="60" cy="60" r="29" fill="${planet}" mask="url(#${id}p)"/>` +
    `<g transform="rotate(-22 60 60)"><g mask="url(#${id}r)"><path d="${RING}" fill-rule="evenodd" fill="${ring}" clip-path="url(#${id}f)"/></g>` +
    `<circle cx="114" cy="60" r="7.5" fill="${ring}"/></g>`
  );
}

/** The mark alone, on nothing. */
export function markSvg({ planet = INK, ring = SIGNAL, size = 120, title } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 120 120">${title ? `<title>${title}</title>` : ""}${markShapes({ planet, ring })}</svg>\n`;
}

/** The mark on a rounded tile, which holds on any background: the boot screen's picture and the app's own icon in lists. */
export function tileSvg({ back = GRAPHITE, planet = BONE, ring = SIGNAL, size = 32, title } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 128 128">${title ? `<title>${title}</title>` : ""}<rect width="128" height="128" rx="28" fill="${back}"/><g transform="translate(-1 4)">${markShapes({ planet, ring })}</g></svg>\n`;
}
