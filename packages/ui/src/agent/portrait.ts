import { AGENT_PORTRAIT_MAX, AGENT_PORTRAIT_MIN } from "@cyryx-orbit/tokens/look";

export function hasPortrait<T extends { portrait?: number; navigator?: boolean }>(
  look: T,
): look is T & { portrait: number } {
  const n = look.portrait;
  return !look.navigator && n !== undefined && Number.isSafeInteger(n) && n >= AGENT_PORTRAIT_MIN;
}

type Context = CanvasRenderingContext2D;
const tau = Math.PI * 2;
// Lobes, depth, aspect, taper, phase (turns), roundness. Keep these indices stable across releases.
const outlines = [
  [5, 0.21, 1, 0, 0, 1],
  [3, 0.14, 0.91, 0.08, 0, 0.81],
  [0, 0, 0.94, 0, 0, 0.62],
  [6, 0.13, 1, 0, 0.5, 1],
  [4, 0.2, 1, 0, 0, 1],
  [2, 0.13, 1, 0.27, 0.5, 0.84],
  [7, 0.12, 0.92, 0, 0.2, 1],
  [3, 0.15, 1, -0.12, 0.5, 1],
  [5, 0.15, 0.91, 0.13, 0.5, 0.86],
  [4, 0.15, 0.89, 0, 0.5, 0.85],
  [8, 0.12, 1, 0, 0, 1],
  [1, 0.17, 1, 0.23, 0, 0.93],
  [6, 0.19, 0.95, 0, 0, 1],
  [2, 0.08, 0.86, -0.18, 0.5, 0.7],
  [3, 0.21, 1, 0, 0.2, 1],
  [0, 0, 1.08, 0.29, 0, 0.72],
  [4, 0.18, 0.94, -0.06, 0.24, 1],
  [5, 0.1, 1.05, 0.21, 0.16, 0.86],
  [9, 0.09, 1, 0, 0, 1],
  [3, 0.1, 1, -0.28, 0.5, 0.7],
  [6, 0.09, 0.88, 0.17, 0.25, 0.76],
  [2, 0.12, 1.07, 0.16, 0, 0.95],
  [7, 0.17, 1, 0, 0.5, 1],
  [4, 0.09, 1.09, 0.19, 0, 0.98],
  [8, 0.08, 0.87, -0.11, 0.5, 0.83],
  [5, 0.22, 0.97, 0, 0.68, 1],
  [3, 0.19, 0.9, 0, 0.74, 1],
  [4, 0.18, 1, 0.22, 0.5, 1],
  [6, 0.14, 1, -0.15, 0.72, 0.96],
  [0, 0, 0.9, -0.24, 0, 0.9],
  [10, 0.095, 0.97, 0.09, 0, 1],
] as const;
const palettes = [
  ["#fff9cf", "#ffb756", "#eb5c51"],
  ["#e3feff", "#74dbff", "#4864f3"],
  ["#ffeafa", "#f799ca", "#c74493"],
  ["#ecffec", "#78eac2", "#149296"],
  ["#faf1ff", "#b8a3ff", "#7552e3"],
  ["#fff3e4", "#ff997a", "#e0495b"],
  ["#efffed", "#bceb69", "#38a680"],
  ["#eeefff", "#91adff", "#5c52dc"],
  ["#fff9e5", "#ffd45b", "#f27c30"],
  ["#dcffff", "#52e0ec", "#047dbe"],
  ["#fff1ff", "#e3a0ff", "#9d4bd6"],
] as const;

function paint(c: Context, id: number, space: boolean) {
  // IDs beyond the catalog are local workspace seeds. Vary the contour as well as
  // the palette so the finite set of catalog outlines never wraps onto itself.
  const generated = id > AGENT_PORTRAIT_MAX;
  const i = id - 1;
  const body = i % outlines.length;
  const variant = (Math.floor(i / outlines.length) + body * 7) % 26;
  const [lobes, depth, aspect, taper, phase, power] = outlines[body] ?? outlines[0];
  const [light, mid, dark] = palettes[(i * 7 + variant * 3) % palettes.length] ?? palettes[0];
  const accent = palettes[(body + variant * 5 + 4) % palettes.length]?.[1] ?? light;
  const ellipse = (x: number, y: number, w: number, h: number, color: string, angle = 0) => {
    c.save();
    c.translate(x, y);
    c.rotate(angle);
    c.beginPath();
    c.ellipse(0, 0, w, h, 0, 0, tau);
    c.fillStyle = color;
    c.fill();
    c.restore();
  };
  const gradient = typeof c.createRadialGradient === "function";
  c.save();
  c.translate(50, 52);
  // Each side has its own rise and sweep, including at icon sizes.
  if (variant >= 13) c.scale(-1, 1);
  const feature = variant % 13;
  switch (feature) {
    case 0:
      // Leave this silhouette uninterrupted. A small glint is clipped to the body below.
      break;
    case 1:
    case 2:
      for (const side of [-1, 1]) {
        const wing = feature === 1;
        ellipse(side * 30, wing ? -9 : -23 + side * 5, wing ? 19 : 10, wing ? 9 : 20, dark, -side * 0.65);
        ellipse(side * 31, wing ? -12 : -26 + side * 5, wing ? 17 : 8, wing ? 6 : 16, accent, -side * 0.65);
      }
      break;
    case 3:
    case 4:
      for (let j = 0; j < (feature === 3 ? 1 : 2); j++) {
        const x = j ? 19 : -24;
        c.beginPath();
        c.moveTo(0, -15);
        c.quadraticCurveTo(0, -40, x, -42 + j * 5);
        c.lineWidth = 3;
        c.strokeStyle = mid;
        c.stroke();
        ellipse(x, -42 + j * 5, 6, 6, accent);
        ellipse(x - 1, -44 + j * 5, 2, 2, light);
      }
      break;
    case 5:
    case 6:
    case 7:
      for (let j = 0; j < feature - 3; j++) {
        const a = -1.2 + j * 0.47;
        ellipse(Math.sin(a) * 31, -Math.cos(a) * 32, 7, 16, j % 2 ? mid : accent, a);
      }
      break;
    case 8:
    case 9:
      for (let j = 0; j < feature - 6; j++) {
        ellipse(-31 + j * 6, 7 + j * 9, 20 - j * 2, 7, j % 2 ? mid : accent, -0.65);
      }
      break;
    case 10:
      ellipse(-28, -27, 16, 15, mid);
      ellipse(-29, -29, 11, 10, light);
      ellipse(27, -29, 10, 10, accent);
      break;
    case 11:
      ellipse(-35, -29, 8, 8, accent);
      ellipse(-20, -41, 4, 4, light);
      break;
    case 12:
      ellipse(24, -26, 10, 23, mid, 0.7);
      ellipse(27, -28, 6, 19, light, 0.7);
      break;
  }
  c.save();
  c.rotate((variant - 12.5) * 0.017);
  if (generated) c.scale(0.9 + (i % 101) / 1000, 0.9 + (Math.floor(i / 101) % 101) / 1000);
  const signed = (x: number) => Math.sign(x) * Math.abs(x) ** power;
  c.beginPath();
  for (let k = 0; k < 144; k++) {
    const t = (tau * k) / 144;
    const detail = generated ? 1 + 0.064 * Math.cos((3 + (i % 5)) * t + ((i % 997) * tau) / 997) : 1;
    const r = detail * (38 - depth * 18) * (1 + depth * Math.cos(lobes * t + phase * tau));
    const x = r * signed(Math.sin(t)) * (1 - taper * Math.cos(t));
    const y = -r * aspect * signed(Math.cos(t));
    if (k) c.lineTo(x, y);
    else c.moveTo(x, y);
  }
  c.closePath();
  c.restore();
  if (gradient) {
    const g = c.createRadialGradient(-12, -17, 1, 0, 0, 44);
    g.addColorStop(0, light);
    g.addColorStop(0.55, mid);
    g.addColorStop(0.91, dark);
    g.addColorStop(1, mid);
    c.fillStyle = g;
  } else c.fillStyle = mid;
  c.fill();
  c.save();
  c.clip();
  if (!gradient) {
    c.globalAlpha = 0.28;
    ellipse(-5, -8, 36, 35, light);
  }
  c.globalAlpha = space ? 0.7 : 0.38;
  ellipse(-15, -20, 9, 4, light, -0.6);
  ellipse(-4, -25, 2.5, 2.5, light);
  if (feature === 0) {
    c.globalAlpha = 0.85;
    ellipse(16, -18, 1.6, 5, light, 0.25);
    ellipse(16, -18, 4, 1.4, light, 0.25);
  }
  c.globalAlpha = space ? 0.45 : 0.24;
  for (let j = 0; j < 1 + (body % 3); j++) ellipse(22 + j * 4, 12 - j * 6, 4 - j * 0.65, 3 - j * 0.55, light, -0.5);
  c.restore();
  if (space) {
    ellipse(0, 2, 24, 16, light);
    ellipse(0, 1, 24, 16, "#161935");
    ellipse(-4, -7, 15, 3, "#2e3556", -0.13);
  }
  c.restore();
}

// Cache only the material. Eyes and motion always use the live pose.
const cache = new Map<string, HTMLCanvasElement>();
export function drawPortraitBody(c: Context, id: number, space: boolean, size: number) {
  if (typeof document === "undefined" || typeof c.createRadialGradient !== "function") {
    paint(c, id, space);
    return;
  }
  const side = size > 128 ? 320 : size > 48 ? 192 : 96;
  const key = id + "-" + side + "-" + space;
  let canvas = cache.get(key);
  if (!canvas) {
    canvas = document.createElement("canvas");
    canvas.width = canvas.height = side;
    const layer = canvas.getContext("2d");
    if (!layer) {
      paint(c, id, space);
      return;
    }
    layer.scale(side / 100, side / 100);
    paint(layer, id, space);
    if (!space) {
      const pixels = layer.getImageData(0, 0, side, side);
      let seed = id;
      for (let i = 0; i < pixels.data.length; i += 4) {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        const grain = (seed >>> 27) - 15;
        for (let j = i; j < i + 3; j++) pixels.data[j] = (pixels.data[j] ?? 0) + grain;
      }
      layer.putImageData(pixels, 0, 0);
    }
    if (cache.size >= 96) cache.delete(cache.keys().next().value ?? "");
  }
  cache.delete(key);
  cache.set(key, canvas);
  c.drawImage(canvas, 0, 0, 100, 100);
}
