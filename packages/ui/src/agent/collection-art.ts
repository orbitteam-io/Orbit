import type { AgentOrbi } from "@cyryx-orbit/tokens/look";
import { bodyFrame, gradientOf } from "./engine.js";
import { drawLedEyes, type LedShape } from "./led-eyes";
import { celestial, displayColor, displays, numberedTint, visibleOrbi } from "./orbit-collection";
import {
  drawPainted,
  eyeLids,
  isOrbiName,
  orbiOf,
  orbiTint,
  type PaintedOptions,
  paintedSprites,
  restingEyes,
} from "./painted";

type Look = PaintedOptions & { name?: string };
type Tile = { image: HTMLCanvasElement; x: number; y: number; light: string };
const tiles = new Map<string, Tile>();

/** Saved looks come first. A real navigator is the only way to claim the original ring. */
export function catalogId(o: Look) {
  if (o.navigator) return "kepler";
  if (o.orbi && isOrbiName(o.orbi) && o.orbi !== "kepler") return visibleOrbi(o.orbi);
  if (o.world) return orbiOf({ world: o.world });
  const name = o.name?.trim().toLowerCase();
  return celestial(name) ? name : undefined;
}

// Round the vertices with quadratic corners.
function hull(n: number) {
  const lobes = [4, 6, 5, 3, 8][n % 5] ?? 4;
  const form = Math.floor(n / 5) % 5;
  const wave = form === 1 || form === 3;
  const count = wave ? 2 * lobes : lobes;
  const vertex = (i: number) => {
    const a = (i * Math.PI * 2) / count - Math.PI / 2 + (form === 2 ? Math.PI / lobes : 0);
    const r = wave && i % 2 ? (form === 3 ? 34 : 38) : 46;
    return [50 + Math.cos(a) * r, 51 + Math.sin(a) * r * 0.99] as const;
  };
  const p = new Path2D();
  const k = form === 4 ? 0.46 : form === 2 ? 0.23 : 0.32;
  for (let i = 0; i < count; i++) {
    const [x, y] = vertex(i);
    const [px, py] = vertex((i + count - 1) % count);
    const [nx, ny] = vertex((i + 1) % count);
    const ax = x + (px - x) * k,
      ay = y + (py - y) * k;
    if (i === 0) p.moveTo(ax, ay);
    else p.lineTo(ax, ay);
    p.quadraticCurveTo(x, y, x + (nx - x) * k, y + (ny - y) * k);
  }
  p.closePath();
  return p;
}

function glass(g: CanvasRenderingContext2D, n: number, color: string) {
  const p = hull(n);
  const y = 51 + (n % 5 === 3 ? (Math.floor(n / 5) % 5 === 2 ? -4 : 5) : 0);
  g.save();
  g.clip(p);
  g.fillStyle = color;
  g.fillRect(0, 0, 100, 100);
  const gloss = g.createRadialGradient(34, 22, 1, 47, 41, 56);
  gloss.addColorStop(0, "#ffffffde");
  gloss.addColorStop(0.27, "#ffffff4a");
  gloss.addColorStop(0.52, "#ffffff00");
  gloss.addColorStop(0.86, "#050d298f");
  gloss.addColorStop(1, "#02061eea");
  g.fillStyle = gloss;
  g.fillRect(0, 0, 100, 100);
  g.strokeStyle = "#ffffff59";
  g.lineWidth = 3;
  g.stroke(p);
  g.restore();
  const strip = g.createLinearGradient(50, y - 14, 50, y + 14);
  strip.addColorStop(0, "#323948");
  strip.addColorStop(0.26, "#0e101b");
  strip.addColorStop(0.8, "#03050b");
  strip.addColorStop(1, "#1e2431");
  g.beginPath();
  g.roundRect(25, y - 13, 50, 26, 13);
  g.fillStyle = strip;
  g.fill();
  g.strokeStyle = "#ffffff80";
  g.lineWidth = 0.85;
  g.stroke();
  return { x: 50, y, light: color };
}

function tile(id: AgentOrbi, size: number, color?: string): Tile | undefined {
  const px = size <= 64 ? 96 : size <= 140 ? 176 : 384;
  const key = [id, px, color].join("/");
  const old = tiles.get(key);
  if (old) return old;
  const art = celestial(id) ? paintedSprites(id, "s", true) : undefined;
  if (celestial(id) && !art) return;
  const image = document.createElement("canvas");
  image.width = image.height = px;
  const ctx = image.getContext("2d");
  if (!ctx) return;
  ctx.scale(px / 100, px / 100);
  let frame: Omit<Tile, "image">;
  if (celestial(id) && art) {
    const tint = orbiTint({ orbi: id, color });
    if (tint && "filter" in ctx) ctx.filter = tint;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(art.body, 0, 0, 100, 100);
    const [x, y, glow] = displays[id];
    frame = { x, y, light: tint && color ? gradientOf(color)[0] : glow };
  } else {
    const tint = numberedTint(id, color);
    frame = glass(
      ctx,
      Number(id.slice(4)) - 1,
      tint.startsWith("hsl(") || tint.startsWith("#") ? tint : gradientOf(tint)[0],
    );
  }
  const value = { image, ...frame };
  if (tiles.size >= 96) tiles.delete(tiles.keys().next().value as string);
  tiles.set(key, value);
  return value;
}

/** The app's existing live pose, LED vocabulary, blink and reduced-motion clock drive every collection. */
export function drawCollection(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, o: Look, t: number) {
  const id = catalogId(o);
  if (!id) return false;
  if (id === "kepler") return drawPainted(ctx, x, y, s, o);
  const sprite = tile(
    id,
    s,
    o.orbi && isOrbiName(o.orbi) && o.orbi !== "kepler" ? displayColor(o.orbi, o.color) : o.color,
  );
  if (!sprite) return false;
  const pose = o.pose ?? {};
  const { sx, sy } = bodyFrame(pose);
  const [tx, ty] = pose.turn ?? [0, 0];
  const [lx, ly] = pose.look ?? [0, 0];
  const { lid, face, widen, cheek } = restingEyes(eyeLids(pose, !!o.sleeping, !!o.working), o.eyes, pose);
  const paint = celestial(id);
  const d = paint ? 11 : 8.7;
  const eye = (sign: number) => ({ x: sign * d + tx * 2 + lx * 9, y: ty * 1.6 + ly * 6, w: d * 0.74, h: d * 1.52 });
  const shape = (i: 0 | 1): LedShape => face?.[i] ?? (cheek >= 0.75 ? "glad" : "open");
  ctx.save();
  ctx.translate(x + s / 2, y + s);
  ctx.scale((s * sx) / 100, (s * sy) / 100);
  ctx.translate(-50, -100);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(sprite.image, 0, 0, 100, 100);
  ctx.translate(sprite.x, sprite.y);
  drawLedEyes(ctx, [eye(-1), eye(1)], { face: "cap", shape: [shape(0), shape(1)], lid, widen, glow: sprite.light, t });
  ctx.restore();
  return true;
}
