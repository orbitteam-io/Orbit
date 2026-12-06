/**
 * The emails' pictures the app's own engines draw, at twice the size the layout shows them:
 *
 *   bun packages/engine/scripts/email-art.ts
 *
 * writes into `apps/web/public/email/` the workspace's computer (`drawComputer` in packages/ui/src/computer/portrait.js)
 * as `COMPUTER` in the layout says, a phone on and off as `HANDSET` says, each colour's face as `FACE` says and
 * `WHOLE_LOOKS`, eyes and accessory (`drawAgent` and `drawAccessory` in packages/ui/src/agent/engine.js), as `WHOLE`
 * says. No browser: a canvas of its own takes what the engines draw here (paths of lines, curves, ellipses and rounded
 * rectangles, filled, stroked or as a clip, under any transform), sampled 8×8 a pixel for a canvas's soft edges. A
 * changed drawing gets a new file name (Gmail's image proxy caches by name).
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { type Ctx2D, drawAccessory, drawAgent } from "@cyryx-orbit/ui/agent/engine";
import {
  COMPUTER_ART,
  COMPUTER_ROWS,
  type ComputerCtx,
  type ComputerState,
  drawComputer,
  type PortraitKind,
} from "@cyryx-orbit/ui/computer/portrait";
import {
  AGENT_FACES,
  COMPUTER,
  FACE,
  faceFile,
  HANDSET,
  SPACE_BAND,
  WHOLE,
  WHOLE_LOOKS,
  wholeFile,
} from "../src/email/layout";

type Pt = [number, number];
/** A subpath in canvas pixels, already under the transform it was drawn with. */
type Sub = { pts: Pt[]; closed: boolean };

/**
 * A `w`×`h` canvas, `k`×`k` samples a pixel; `pixels()` reads it back as straight RGBA. Paths are flattened to
 * polygons and filled by the non-zero rule, a sample at a time; a stroke is every sample within half the line's width
 * of the path (round caps and joins, the only ones the engines ask for).
 */
function canvas(w: number, h: number, k: number) {
  const [W, H] = [w * k, h * k];
  /** Premultiplied RGBA, each 0..1, a sample each. */
  const px = new Float64Array(W * H * 4);
  /** The transform as a canvas keeps it: x' = a·x + c·y + e, y' = b·x + d·y + f. */
  let m = [1, 0, 0, 1, 0, 0];
  /** The samples the clip leaves, or null with none. */
  let clip: Uint8Array | null = null;
  let subs: Sub[] = [];
  /** The path's last point, in canvas pixels. */
  let last: Pt | null = null;
  let fill = [0, 0, 0, 1];
  let stroke = [0, 0, 0, 1];
  let lineWidth = 1;
  const saved: { m: number[]; clip: Uint8Array | null; fill: number[]; stroke: number[]; lineWidth: number }[] = [];
  const at = (x: number, y: number): Pt => {
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
    return [a * x + c * y + e, b * x + d * y + f];
  };
  const stretch = () => {
    const [a = 1, b = 0, c = 0, d = 1] = m;
    return Math.sqrt(Math.abs(a * d - b * c));
  };
  const moveTo = (x: number, y: number) => {
    last = at(x, y);
    subs.push({ pts: [last], closed: false });
  };
  const lineTo = (x: number, y: number) => {
    const sub = subs.at(-1);
    if (!sub) return moveTo(x, y);
    last = at(x, y);
    sub.pts.push(last);
  };
  /** The samples inside these subpaths (each closed, as a fill closes them): the non-zero rule, row by row. */
  const inside = (paths: Sub[]) => {
    const mask = new Uint8Array(W * H);
    const edges: [number, number, number, number][] = [];
    for (const { pts } of paths)
      pts.forEach(([ax, ay], i) => {
        const [bx, by] = pts[(i + 1) % pts.length] ?? [ax, ay];
        if (ay !== by) edges.push([ax * k, ay * k, bx * k, by * k]);
      });
    for (let j = 0; j < H; j++) {
      const y = j + 0.5;
      const cuts: [number, number][] = [];
      for (const [ax, ay, bx, by] of edges)
        if ((ay <= y && by > y) || (by <= y && ay > y))
          cuts.push([ax + ((y - ay) * (bx - ax)) / (by - ay), by > ay ? 1 : -1]);
      cuts.sort((p, q) => p[0] - q[0]);
      let turns = 0;
      cuts.forEach(([x, turn], n) => {
        turns += turn;
        const next = cuts[n + 1];
        if (!turns || !next) return;
        const to = Math.min(W - 1, Math.ceil(next[0] - 0.5) - 1);
        for (let i = Math.max(0, Math.ceil(x - 0.5)); i <= to; i++) mask[j * W + i] = 1;
      });
    }
    return mask;
  };
  /** The samples within half the line's width of these subpaths. */
  const along = (paths: Sub[]) => {
    const mask = new Uint8Array(W * H);
    const half = ((lineWidth * stretch()) / 2) * k;
    for (const { pts, closed } of paths) {
      const line = closed && pts[0] ? [...pts, pts[0]] : pts;
      line.forEach(([px0, py0], n) => {
        const [ax, ay] = [px0 * k, py0 * k];
        const [bx, by] = line[n + 1] ? [(line[n + 1]?.[0] ?? 0) * k, (line[n + 1]?.[1] ?? 0) * k] : [ax, ay];
        const [dx, dy] = [bx - ax, by - ay];
        const [i0, i1] = [Math.floor(Math.min(ax, bx) - half), Math.ceil(Math.max(ax, bx) + half)];
        const [j0, j1] = [Math.floor(Math.min(ay, by) - half), Math.ceil(Math.max(ay, by) + half)];
        for (let j = Math.max(0, j0); j < Math.min(H, j1); j++)
          for (let i = Math.max(0, i0); i < Math.min(W, i1); i++) {
            const [x, y] = [i + 0.5, j + 0.5];
            const u = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
            if (Math.hypot(x - ax - u * dx, y - ay - u * dy) <= half) mask[j * W + i] = 1;
          }
      });
    }
    return mask;
  };
  // Source-over, as a canvas paints; clearing leaves nothing.
  const paint = (mask: Uint8Array, [r = 0, g = 0, b = 0, a = 1]: number[], clear = false) => {
    for (let n = 0; n < mask.length; n++) {
      if (!mask[n] || (clip && !clip[n])) continue;
      const src = clear ? [0, 0, 0, 0] : [r * a, g * a, b * a, a];
      for (const [c, v] of src.entries()) px[n * 4 + c] = v + (px[n * 4 + c] ?? 0) * (clear ? 0 : 1 - a);
    }
  };
  const colour = (c: unknown) => {
    const s = String(c);
    const rgba = /^rgba?\(([^)]+)\)$/.exec(s)?.[1]?.split(",").map(Number);
    const n = Number.parseInt(s.slice(1, 7), 16);
    return rgba
      ? [(rgba[0] ?? 0) / 255, (rgba[1] ?? 0) / 255, (rgba[2] ?? 0) / 255, rgba[3] ?? 1]
      : [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
  };
  /** An arc of an ellipse as a canvas adds it: joined by a line to the path's last point, when there is one. */
  const ellipse = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    rotation: number,
    from: number,
    to: number,
    anticlockwise = false,
  ) => {
    const TAU = Math.PI * 2;
    const turn = anticlockwise ? from - to : to - from;
    const span = turn >= TAU ? TAU : ((turn % TAU) + TAU) % TAU;
    const steps = Math.max(8, Math.ceil((span / TAU) * 128));
    const [cos, sin] = [Math.cos(rotation), Math.sin(rotation)];
    for (let i = 0; i <= steps; i++) {
      const a = from + ((anticlockwise ? -span : span) * i) / steps;
      const [x, y] = [rx * Math.cos(a), ry * Math.sin(a)];
      const p: Pt = [cx + x * cos - y * sin, cy + x * sin + y * cos];
      if (i === 0 && !subs.at(-1)) moveTo(...p);
      else lineTo(...p);
    }
  };
  const curve = (points: (t: number) => Pt) => {
    for (let i = 1; i <= 24; i++) lineTo(...points(i / 24));
  };
  /** The path's last point back in the space the caller draws in (a curve starts there). */
  const here = (): Pt => {
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
    const [x, y] = last ?? [e, f];
    const det = a * d - b * c || 1;
    return [(d * (x - e) - c * (y - f)) / det, (a * (y - f) - b * (x - e)) / det];
  };
  const rect = (x: number, y: number, bw: number, bh: number): Sub => ({
    pts: [at(x, y), at(x + bw, y), at(x + bw, y + bh), at(x, y + bh)],
    closed: true,
  });
  const ctx = {
    set fillStyle(c: unknown) {
      fill = colour(c);
    },
    set strokeStyle(c: unknown) {
      stroke = colour(c);
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(v: number) {
      lineWidth = v;
    },
    lineCap: "round",
    lineJoin: "round",
    save: () => saved.push({ m, clip, fill, stroke, lineWidth }),
    restore: () => {
      const s = saved.pop();
      if (s) ({ m, clip, fill, stroke, lineWidth } = s);
    },
    translate: (x: number, y: number) => {
      const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
      m = [a, b, c, d, e + a * x + c * y, f + b * x + d * y];
    },
    scale: (x: number, y: number) => {
      const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
      m = [a * x, b * x, c * y, d * y, e, f];
    },
    rotate: (angle: number) => {
      const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = m;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      m = [a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin, e, f];
    },
    beginPath: () => {
      subs = [];
      last = null;
    },
    moveTo,
    lineTo,
    closePath: () => {
      const sub = subs.at(-1);
      if (!sub) return;
      sub.closed = true;
      last = sub.pts[0] ?? last;
    },
    quadraticCurveTo: (x1: number, y1: number, x: number, y: number) => {
      const [x0, y0] = here();
      curve((t) => [
        (1 - t) ** 2 * x0 + 2 * (1 - t) * t * x1 + t * t * x,
        (1 - t) ** 2 * y0 + 2 * (1 - t) * t * y1 + t * t * y,
      ]);
    },
    bezierCurveTo: (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => {
      const [x0, y0] = here();
      curve((t) => [
        (1 - t) ** 3 * x0 + 3 * (1 - t) ** 2 * t * x1 + 3 * (1 - t) * t * t * x2 + t ** 3 * x,
        (1 - t) ** 3 * y0 + 3 * (1 - t) ** 2 * t * y1 + 3 * (1 - t) * t * t * y2 + t ** 3 * y,
      ]);
    },
    ellipse,
    roundRect: (x: number, y: number, bw: number, bh: number, radii: number | number[] = 0) => {
      const [tl = 0, tr = tl, br = tl, bl = tr] = typeof radii === "number" ? [radii] : radii;
      const most = Math.min(bw, bh) / 2;
      const corner = (cx: number, cy: number, r: number, from: number) => {
        if (r <= 0) return lineTo(cx, cy);
        for (let i = 0; i <= 16; i++) {
          const a = from + (Math.PI / 2) * (i / 16);
          lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a));
        }
      };
      const r = [tl, tr, br, bl].map((v) => Math.max(0, Math.min(v, most)));
      subs.push({ pts: [], closed: true });
      corner(x + (r[0] ?? 0), y + (r[0] ?? 0), r[0] ?? 0, Math.PI);
      corner(x + bw - (r[1] ?? 0), y + (r[1] ?? 0), r[1] ?? 0, -Math.PI / 2);
      corner(x + bw - (r[2] ?? 0), y + bh - (r[2] ?? 0), r[2] ?? 0, 0);
      corner(x + (r[3] ?? 0), y + bh - (r[3] ?? 0), r[3] ?? 0, Math.PI / 2);
    },
    clip: () => {
      const mask = inside(subs);
      const kept = clip;
      clip = kept ? mask.map((v, n) => v & (kept[n] ?? 0)) : mask;
    },
    fill: () => paint(inside(subs), fill),
    stroke: () => paint(along(subs), stroke),
    fillRect: (x: number, y: number, bw: number, bh: number) => paint(inside([rect(x, y, bw, bh)]), fill),
    clearRect: (x: number, y: number, bw: number, bh: number) => paint(inside([rect(x, y, bw, bh)]), fill, true),
  };
  const pixels = () => {
    const out = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const sum = [0, 0, 0, 0];
        for (let j = 0; j < k; j++)
          for (let i = 0; i < k; i++)
            for (let c = 0; c < 4; c++) sum[c] = (sum[c] ?? 0) + (px[((y * k + j) * W + x * k + i) * 4 + c] ?? 0);
        const [r = 0, g = 0, b = 0, a = 0] = sum;
        out.set(a ? [r, g, b].map((v) => Math.round((v / a) * 255)) : [0, 0, 0], (y * w + x) * 4);
        out[(y * w + x) * 4 + 3] = Math.round((a / (k * k)) * 255);
      }
    return out;
  };
  return { ctx: ctx as unknown as Ctx2D & ComputerCtx, pixels };
}

function save(file: string, w: number, h: number, rgba: Uint8Array) {
  // Each row starts with its filter byte: 0, none.
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const chunk = (type: string, data: Buffer) => {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, data.length + 8)), data.length + 8);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  // 8 bits a channel, RGBA.
  head.set([8, 6], 8);
  const path = resolve(import.meta.dir, "../../../apps/web/public/email", file);
  writeFileSync(
    path,
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", head),
      chunk("IDAT", deflateSync(raw, { level: 9 })),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
  console.log(`${path}: ${w}×${h}, shown at ${w / 2}×${h / 2}`);
}

// A portrait: a sample a cell, then each cell a square of pixels.
function portrait(file: string, kind: PortraitKind, state: ComputerState) {
  const [first, drawn] = COMPUTER_ART[kind];
  const [x0, cols] = [first - COMPUTER.margin, drawn + 2 * COMPUTER.margin];
  const [y0, rows] = COMPUTER_ROWS[kind];
  const scale = COMPUTER.cell * 2;
  // Drawn straight at its size, smooth: the engine's grid scaled up under the transform, never its pixels.
  const big = canvas(cols * scale, rows * scale, 8);
  big.ctx.scale(scale, scale);
  big.ctx.translate(-x0, -y0);
  drawComputer(big.ctx, kind, state, { t: COMPUTER.t });
  save(file, cols * scale, rows * scale, big.pixels());
}
portrait(COMPUTER.file, COMPUTER.kind, "online");
portrait(HANDSET.on, HANDSET.kind, "online");
portrait(HANDSET.off, HANDSET.kind, "offline");

// Each colour's face: the planet alone, its eyes round, with room around it for a ring.
for (const color of AGENT_FACES) {
  const face = canvas(FACE.size * 2, FACE.size * 2, 8);
  drawAgent(face.ctx, FACE.x * 2, FACE.y * 2, FACE.body * 2, { color, eyes: "round" });
  save(faceFile(color), FACE.size * 2, FACE.size * 2, face.pixels());
}

// The looks drawn whole, each body where and as large as the colour faces draw it.
for (const look of WHOLE_LOOKS) {
  const face = canvas(WHOLE.width * 2, WHOLE.height * 2, 8);
  drawAgent(face.ctx, WHOLE.x * 2, WHOLE.y * 2, WHOLE.body * 2, {
    color: look.color,
    eyes: look.eyes,
    after: (ctx, s, frame) => drawAccessory(ctx, s, look.accessory, frame),
  });
  save(wholeFile(look), WHOLE.width * 2, WHOLE.height * 2, face.pixels());
}

/**
 * The band over the footer: deep space dithered toward a violet glow, a seeded field of stars, and two planets of the
 * crew. Cells of 3 pixels on the 2× picture, a Bayer 4×4 threshold between neighbouring tones, rounded ends.
 */
function spaceBand() {
  const [W, H] = [SPACE_BAND.width * 2, SPACE_BAND.height * 2];
  const CELL = 3;
  const TONES = ["#05081a", "#080d26", "#0c1434", "#121d47", "#1a275c", "#263274", "#38398a", "#4d429c"].map((c) => [
    Number.parseInt(c.slice(1, 3), 16),
    Number.parseInt(c.slice(3, 5), 16),
    Number.parseInt(c.slice(5, 7), 16),
  ]);
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
  // Two glows: a wide one to the right, a faint one at the left.
  const glow = (u: number, v: number) =>
    0.62 * Math.exp(-((u - 0.86) ** 2 / 0.05 + (v - 0.9) ** 2 / 0.5)) +
    0.3 * Math.exp(-((u - 0.12) ** 2 / 0.02 + (v - 1) ** 2 / 0.4)) +
    0.12 * u;
  const out = new Uint8Array(W * H * 4);
  const levels = TONES.length - 1;
  for (let cy = 0; cy * CELL < H; cy++)
    for (let cx = 0; cx * CELL < W; cx++) {
      const f = Math.min(1, glow((cx * CELL) / W, (cy * CELL) / H)) * levels;
      const lo = Math.floor(f);
      const tone = TONES[Math.min(levels, f - lo > (BAYER[((cy & 3) << 2) | (cx & 3)] ?? 0.5) ? lo + 1 : lo)] ?? [
        0, 0, 0,
      ];
      for (let y = cy * CELL; y < Math.min(H, cy * CELL + CELL); y++)
        for (let x = cx * CELL; x < Math.min(W, cx * CELL + CELL); x++) out.set([...tone, 255], (y * W + x) * 4);
    }
  // Stars, seeded so the picture is the same on every run.
  let seed = 7;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  const cellAt = (cx: number, cy: number, rgb: number[], a = 1) => {
    for (let y = cy * CELL; y < Math.min(H, cy * CELL + CELL); y++)
      for (let x = cx * CELL; x < Math.min(W, cx * CELL + CELL); x++) {
        const i = (y * W + x) * 4;
        for (let c = 0; c < 3; c++) out[i + c] = Math.round((out[i + c] ?? 0) * (1 - a) + (rgb[c] ?? 0) * a);
      }
  };
  const [cols, rows] = [Math.ceil(W / CELL), Math.ceil(H / CELL)];
  for (let n = 0; n < 70; n++) {
    const [cx, cy] = [Math.floor(rand() * cols), Math.floor(rand() * rows)];
    const warm = rand() < 0.25;
    cellAt(cx, cy, warm ? [255, 236, 200] : [220, 232, 255], 0.35 + rand() * 0.6);
  }
  // A few bright ones as small crosses.
  for (const [u, v] of [
    [0.06, 0.3],
    [0.47, 0.25],
    [0.63, 0.7],
    [0.95, 0.28],
  ] as const) {
    const [cx, cy] = [Math.round(u * cols), Math.round(v * rows)];
    cellAt(cx, cy, [255, 255, 255]);
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const)
      cellAt(cx + dx, cy + dy, [200, 215, 255], 0.55);
  }
  // Two planets of the crew, as the faces draw them, over the field.
  const crew = canvas(W, H, 8);
  const body = 34;
  drawAgent(crew.ctx, W * 0.3, (H - body) / 2 - 2, body, { color: "amber", eyes: "round" });
  drawAgent(crew.ctx, W * 0.78, (H - body) / 2 - 2, body, { color: "violet", eyes: "round" });
  const top = crew.pixels();
  for (let i = 0; i < W * H; i++) {
    const a = (top[i * 4 + 3] ?? 0) / 255;
    if (a)
      for (let c = 0; c < 3; c++)
        out[i * 4 + c] = Math.round((out[i * 4 + c] ?? 0) * (1 - a) + (top[i * 4 + c] ?? 0) * a);
  }
  // Rounded ends.
  const R = 12;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const dx = x < R ? R - x - 0.5 : x >= W - R ? x - (W - R) + 0.5 : 0;
      const dy = y < R ? R - y - 0.5 : y >= H - R ? y - (H - R) + 0.5 : 0;
      if (!dx || !dy) continue;
      const d = Math.hypot(dx, dy);
      out[(y * W + x) * 4 + 3] = Math.round(255 * Math.max(0, Math.min(1, R - d + 0.5)));
    }
  save(SPACE_BAND.file, W, H, out);
}
spaceBand();
