export type LensSource = "wiki" | "message" | "event";
export type LensRecord = {
  title: string;
  version: string;
  excerpt: string;
  ref: { source: LensSource; id: string; offset: number; occurrence: string; until: number; proof: string };
};
export type Observation = { kind: "text" | "crop"; data: string } | { kind: "record"; record: LensRecord };
type Point = { x: number; y: number };
export type Rect = Point & { w: number; h: number };

/** Coordinates relative to the displayed bitmap, never to a virtual desktop.
 * Rounding inwards keeps every pixel beyond the selection off the wire. Masks round outwards. */
export function lensRect(from: Point, to: Point, view: Rect, width: number, height: number, mask = false): Rect | null {
  if (
    [from.x, from.y, to.x, to.y, view.x, view.y, view.w, view.h, width, height].some((n) => !Number.isFinite(n)) ||
    view.w <= 0 ||
    view.h <= 0 ||
    width <= 0 ||
    height <= 0
  )
    return null;
  const roundStart = mask ? Math.floor : Math.ceil;
  const roundEnd = mask ? Math.ceil : Math.floor;
  const x = Math.max(0, roundStart(((Math.min(from.x, to.x) - view.x) * width) / view.w));
  const y = Math.max(0, roundStart(((Math.min(from.y, to.y) - view.y) * height) / view.h));
  const w = Math.min(width, roundEnd(((Math.max(from.x, to.x) - view.x) * width) / view.w)) - x;
  const h = Math.min(height, roundEnd(((Math.max(from.y, to.y) - view.y) * height) / view.h)) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}
export function selectionFits(items: Observation[]) {
  return (
    items.length > 0 &&
    items.length <= 6 &&
    items.every((i) =>
      i.kind === "record"
        ? !!i.record.ref.proof && i.record.ref.until > Date.now()
        : i.data.trim() && (i.kind === "crop" || i.data.length <= 8000),
    ) &&
    items.reduce((sum, item) => sum + (item.kind === "crop" ? item.data.length : 0), 0) <= 4_000_000
  );
}
export function moveItem<T>(items: T[], index: number, delta: 1 | -1) {
  const next = items.slice();
  if (index >= 0 && index < next.length && index + delta >= 0 && index + delta < next.length)
    next.splice(index + delta, 0, ...next.splice(index, 1));
  return next;
}
