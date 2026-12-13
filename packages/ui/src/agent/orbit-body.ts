/** The opt-in workspace's bodies. No change to the saved look or the live animation clock. */
import { drawCollection } from "./collection-art";
import { bodyFrame } from "./engine.js";
import { drawLedEyes, type LedShape } from "./led-eyes";
import { eyeLids, type PaintedOptions, restingEyes } from "./painted";

const crew = {
  kepler: ["#13cdbb", "saturn"],
  argo: ["#377dff", "diamond"],
  lyra: ["#ff697c", "cloud"],
  orion: ["#ff9134", "comet"],
  nova: ["#ac7aff", "star"],
  atlas: ["#4bdba0", "hexagon"],
  vega: ["#ffc349", "triangle"],
  cosmo: ["#a8bfd6", "moon"],
} as const;

type Identity = { key?: string; name?: string };
type Look = PaintedOptions & Identity;
type Shape = (typeof crew)[keyof typeof crew][1] | "asteroid";
interface Body {
  color: string;
  shape: Shape;
  seed: number;
}

function hash(key: string) {
  let h = 2166136261;
  for (const ch of key) h = Math.imul(h ^ (ch.codePointAt(0) ?? 0), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  return (h ^ (h >>> 15)) >>> 0;
}

function signature(name?: string) {
  const k = name?.trim().toLowerCase();
  return k && Object.hasOwn(crew, k) ? crew[k as keyof typeof crew] : undefined;
}

export function orbitBody(o: Look): Body {
  if (o.navigator) return { color: crew.kepler[0], shape: "saturn", seed: 0 };
  const selected = o.orbi === "kepler" ? undefined : signature(o.orbi);
  const named = signature(o.name);
  // A stored catalog body stays an option in the editor. Reserve the ring for the navigator.
  const model = named && named !== crew.kepler ? named : !o.key ? selected : undefined;
  const seed = hash([o.key ?? o.name, o.orbi, o.world, o.color].join("|"));
  const custom = o.color && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : undefined;
  const hue = (seed % 36000) / 100;
  const color = custom ?? model?.[0] ?? `hsl(${hue},${63 + ((seed >>> 16) % 26)}%,${52 + ((seed >>> 24) % 17)}%)`;
  return { shape: model?.[1] ?? "asteroid", color, seed };
}

const paths = {
  diamond: "M50 4 Q57 4 66 12 L88 35 Q103 50 88 65 L65 89 Q50 103 35 89 L12 65 Q-3 50 12 35 L35 12 Q43 4 50 4Z",
  cloud: "M26 37 C29 2 71 2 74 37 C108 40 104 94 68 90 Q56 90 50 85 Q42 91 31 90 C-4 93 -8 43 26 37Z",
  comet: "M8 63 C8 37 38 21 88 6 Q98 3 94 15 C81 66 67 94 40 94 C22 94 8 81 8 63Z",
  star: "M39 13 Q50 -6 61 13 L71 30 L90 40 Q105 50 90 60 L71 70 L60 89 Q50 106 40 89 L29 70 L10 60 Q-5 50 10 40 L29 30Z",
  hexagon:
    "M40 6 Q50 1 60 6 L86 21 Q93 26 93 37 L93 63 Q93 74 86 79 L60 94 Q50 99 40 94 L14 79 Q7 74 7 63 L7 37 Q7 26 14 21Z",
  triangle: "M32 17 Q50 -10 68 17 L94 65 Q103 89 76 90 L24 90 Q-3 89 6 65Z",
  moon: "M82 32 C93 30 97 43 94 60 A45 45 0 1 1 53 5 C70 5 60 30 82 32Z",
  saturn: "M50 14 A36 36 0 1 1 49.99 14Z",
};

// A smooth, closed outline with independent aspect, lobe count, tilt and bevel.
// The agent id differentiates two agents wearing the same catalog body, including after #56.
function outline(b: Body) {
  if (b.shape !== "asteroid") return new Path2D(paths[b.shape]);
  const p = new Path2D();
  const n = 3 + (b.seed % 5);
  const phase = ((b.seed >>> 5) % 628) / 100;
  const depth = 0.055 + ((b.seed >>> 12) % 155) / 1000;
  const ratio = 0.84 + (b.seed >>> 24) / 1600;
  for (let i = 0; i < 80; i++) {
    const t = (Math.PI * i) / 40;
    const r = (46 / (1 + depth)) * (1 + depth * Math.cos(n * t + phase) + 0.05 * Math.cos(2 * t + phase));
    const x = 50 + r * Math.cos(t);
    const y = 50 + ratio * r * Math.sin(t);
    if (i === 0) p.moveTo(x, y);
    else p.lineTo(x, y);
  }
  p.closePath();
  return p;
}

// Reuse the expensive shading across frames and messages. Release older sizes as the roster changes.
const sprites = new Map<string, HTMLCanvasElement>();
function renderBody(body: Body, px: number) {
  const key = [body.shape, body.color, body.shape === "asteroid" ? body.seed : 0, px].join("/");
  const cached = sprites.get(key);
  if (cached) return cached;
  const tile = document.createElement("canvas");
  tile.width = tile.height = px;
  const g = tile.getContext("2d");
  if (!g) return;
  g.scale(px / 100, px / 100);
  const p = outline(body);
  const ring = body.shape === "saturn";
  const orbit = (a: number, b: number) => {
    g.beginPath();
    g.ellipse(50, 53, 48, 12, -0.32, a, b);
    g.lineWidth = 3.3;
    g.strokeStyle = "#d4f6f6";
    g.stroke();
  };
  if (ring) orbit(Math.PI, 2 * Math.PI);
  g.fillStyle = body.color;
  g.fill(p);
  const satin = g.createRadialGradient(35, 22, 1, 49, 46, ring ? 43 : 55);
  satin.addColorStop(0, "rgba(255,255,255,.91)");
  satin.addColorStop(0.21, "rgba(255,255,255,.38)");
  satin.addColorStop(0.52, "rgba(255,255,255,0)");
  satin.addColorStop(0.89, "rgba(2,5,21,.62)");
  satin.addColorStop(1, "rgba(5,9,28,.33)");
  g.fillStyle = satin;
  g.fill(p);
  g.strokeStyle = "rgba(255,255,255,.25)";
  g.lineWidth = 1.1;
  g.stroke(p);
  if (ring) orbit(0, Math.PI);
  if (sprites.size >= 128) sprites.delete(sprites.keys().next().value as string);
  sprites.set(key, tile);
  return tile;
}

export function drawOrbitBody(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, o: Look, t: number) {
  if (typeof Path2D === "undefined" || typeof document === "undefined" || !ctx.roundRect) return false;
  if (drawCollection(ctx, x, y, s, o, t)) return true;
  const body = orbitBody(o);
  const sprite = renderBody(body, Math.min(256, Math.max(64, Math.ceil(s / 16) * 16)));
  if (!sprite) return false;
  const pose = o.pose ?? {};
  const { sx, sy } = bodyFrame(pose);
  const { lid, face, widen, cheek } = restingEyes(eyeLids(pose, !!o.sleeping, !!o.working), o.eyes, pose);
  const [tx, ty] = pose.turn ?? [0, 0];
  const [lx, ly] = pose.look ?? [0, 0];
  const comet = body.shape === "comet";
  const ring = body.shape === "saturn";
  const low = body.shape === "cloud" || body.shape === "triangle";
  ctx.save();
  ctx.translate(x + s / 2, y + s);
  ctx.scale((s * sx) / 100, (s * sy) / 100);
  ctx.translate(-50, -100);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(sprite, 0, 0, 100, 100);
  ctx.translate((comet ? 43 : 50) + tx * 3, (comet ? 58 : ring ? 45 : low ? 56 : 50) + ty * 2);
  ctx.rotate(ring ? -0.21 : comet ? -0.13 : 0);
  ctx.beginPath();
  ctx.roundRect(-23, -12, 46, 24, 12);
  ctx.fillStyle = "#070a14";
  ctx.fill();
  ctx.lineWidth = 1.25;
  ctx.strokeStyle = "rgba(255,255,255,.35)";
  ctx.stroke();
  ctx.clip();
  const eye = (dx: number) => ({ x: dx + lx * 18, y: ly * 13, w: 5.6, h: 12 });
  const shape = (i: 0 | 1): LedShape => face?.[i] ?? (cheek >= 0.75 ? "glad" : "open");
  drawLedEyes(ctx, [eye(-8), eye(8)], { face: "cap", shape: [shape(0), shape(1)], lid, widen, glow: body.color, t });
  ctx.restore();
  return true;
}
