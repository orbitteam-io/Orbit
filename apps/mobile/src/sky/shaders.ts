/**
 * The sky drawings as SkSL runtime shaders: one pass per screen pixel, each field blended smoothly between its
 * tones (./math.ts mirrors the fields and is tested against the web's).
 *
 * Uniforms shared by all: `size` (points), `px` (points per cell), `t` (seconds), `last` (index of the
 * last tone), `pal[8]` (tones, padded), `fade` (from this height, as a share, the drawing fades out to
 * the bottom like the web's mask; 2 = no fade), `fadeTop` (down to this height, as a share, the drawing comes in
 * from nothing in a smooth ramp, so a band laid mid-screen never starts on a hard line; 0 = none),
 * `clear` (1 = the first tone is see-through, for a drawing over glass). Arrays are only read with loop indices (SkSL rule).
 */
export type DitherKind =
  | "sky"
  | "computer"
  | "fuse"
  | "bar"
  | "track"
  | "sweep"
  | "pill"
  | "horizon"
  | "workspace"
  | "forming"
  | "card";

const PRELUDE = `
uniform float2 size;
uniform float px;
uniform float t;
uniform float last;
uniform float fade;
uniform float fadeTop;
uniform float clear;
uniform float4 pal[8];

float hash2(float a, float b) {
  return fract(sin(a * 127.1 + b * 311.7) * 43758.5453);
}

float4 tone(float idx) {
  float4 c = pal[0];
  for (int i = 1; i < 8; i++) {
    if (abs(float(i) - idx) < 0.5) c = pal[i];
  }
  return c;
}
`;

const MAIN = `
half4 main(float2 pos) {
  float x = floor(pos.x / px);
  float y = floor(pos.y / px);
  float w = max(2.0, ceil(size.x / px));
  float h = max(2.0, ceil(size.y / px));
  float u = pos.x / (w * px);
  float v = pos.y / (h * px);
  float f = clamp(field(u, v, x, y), 0.0, 1.0);
  float s = f * last;
  float b = floor(s);
  float4 c = mix(tone(b), tone(min(b + 1.0, last)), s - b);
  float yy = pos.y / size.y;
  float a = yy < fade ? 1.0 : clamp(1.0 - (yy - fade) / max(0.001, 1.0 - fade), 0.0, 1.0);
  if (fadeTop > 0.0) a *= smoothstep(0.0, fadeTop, yy);
  if (clear > 0.5) a *= clamp(s, 0.0, 1.0);
  return half4(c.rgb * a, a);
}
`;

/**
 * Drawings that put something over their field (the workspace sky's stars): `overlay` gives 0 (the
 * field shows), 1 (tone 6) or 2 (tone 7); the field's own tones end at `top`, not at the last one.
 */
const MAIN_OVERLAY = `
half4 main(float2 pos) {
  float x = floor(pos.x / px);
  float y = floor(pos.y / px);
  float w = max(2.0, ceil(size.x / px));
  float h = max(2.0, ceil(size.y / px));
  float u = pos.x / (w * px);
  float v = pos.y / (h * px);
  float f = clamp(field(u, v, x, y), 0.0, 1.0);
  float s = f * top;
  float b = floor(s);
  float4 c = mix(tone(b), tone(min(b + 1.0, top)), s - b);
  float o = overlay(x, y, w, h);
  if (o > 0.5) {
    // A star: a soft round point in its cell, not a square.
    float2 d = fract(pos / px) - 0.5;
    float k = 1.0 - smoothstep(0.18, 0.5, length(d));
    c = mix(c, tone(o > 1.5 ? 7.0 : 6.0), k);
  }
  float yy = pos.y / size.y;
  float a = yy < fade ? 1.0 : clamp(1.0 - (yy - fade) / max(0.001, 1.0 - fade), 0.0, 1.0);
  if (fadeTop > 0.0) a *= smoothstep(0.0, fadeTop, yy);
  if (clear > 0.5) a *= clamp(s, 0.0, 1.0);
  return half4(c.rgb * a, a);
}
`;

/** Kinds drawn with `MAIN_OVERLAY`. */
const OVERLAID: ReadonlySet<DitherKind> = new Set(["workspace"]);

const FIELDS: Record<DitherKind, string> = {
  // The workspace's sky (@cyryx-orbit/ui sky/workspace): `phoneField`, then `starAt` in PHONE_AREA, line by line, a
  // few more stars at hour 0 (the Cloud) than at hour 1 (a server of one's own): `STAR_SHARE`.
  workspace: `
uniform float hour;
uniform float top;
float smooth01(float a, float b, float x) {
  float e = clamp((x - a) / (b - a), 0.0, 1.0);
  return e * e * (3.0 - 2.0 * e);
}
float field(float u, float v, float x, float y) {
  float down = 1.0 - smooth01(0.25, 1.0, v);
  return down * (0.6 + 0.3 * u) + 0.05 * sin(u * 5.0 + v * 4.0 + t * 0.5);
}
float overlay(float x, float y, float w, float h) {
  float x0 = 0.5;
  float y0 = 0.05;
  float y1 = 0.42;
  if (x < w * x0) return 0.0;
  if (y < h * y0 || y > h * y1) return 0.0;
  float k = hash2(x, y);
  if (k < (hour < 0.5 ? 0.962 : 0.975)) return 0.0;
  float phase = mod(t * 0.7 + k * 600.0, 6.0);
  if (phase > 5.2) return 0.0;
  return phase < 0.6 ? 1.0 : 2.0;
}
`,
  sky: `
float field(float u, float v, float x, float y) {
  float dx = (u - 0.5) * 1.5;
  float dy = (v - 0.78) * 1.8;
  float f = 0.85 * exp(-(dx * dx + dy * dy) / 0.26);
  f *= 1.0 + 0.06 * sin(t * 0.6 + u * 5.0);
  float k = min(1.0, (1.0 - v) / 0.5);
  f *= k * k * (3.0 - 2.0 * k);
  float hh = hash2(x, y);
  if (f < 0.12 && hh > 0.988 && v < 0.7) {
    // A star: a soft round point in its cell.
    float2 d = float2(u * max(2.0, ceil(size.x / px)) - x, v * max(2.0, ceil(size.y / px)) - y) - 0.5;
    float k = 1.0 - smoothstep(0.15, 0.5, length(d));
    f = mix(f, 0.45 + 0.4 * sin(t * 1.6 + hh * 90.0), k);
  }
  return f;
}
`,
  // A service's own sky on its page: its color from the top down into the surface by `reach` of the height, a
  // slow wave on its horizon; still (a page, not a scene).
  card: `
uniform float reach;
float field(float u, float v, float x, float y) {
  return 1.0 - v / max(0.05, reach) + 0.05 * sin(u * 6.2832 + 0.8);
}
`,
  // Behind an agent's computer while its screen opens: the web's `ComputerSky`, the same field.
  computer: `
float field(float u, float v, float x, float y) {
  return 0.78 - 0.18 * u - 0.4 * v + 0.06 * sin(u * 5.0 + t * 0.5);
}
`,
  // The launch splash: the sky up to `level` (share of the height from the
  // bottom), a soft wave on its top edge, deepest at the bottom.
  horizon: `
uniform float level;
float field(float u, float v, float x, float y) {
  float edge = v - (1.0 - level) + 0.08 * level * sin(u * 6.0 + t * 1.1);
  float s = clamp(edge / max(0.0001, level), 0.0, 1.0);
  return s * s * (3.0 - 2.0 * s) * 0.97;
}
`,
  fuse: `
uniform float remaining;
float field(float u, float v, float x, float y) {
  float rem = max(0.0, remaining);
  if (u > rem) return mod(floor(u * 140.0), 3.0) < 0.5 ? 0.12 : 0.0;
  float d = rem - u;
  float edge = exp(-(d * d) / 0.0006) * (0.75 + 0.25 * sin(t * 9.0 + u * 40.0));
  return min(1.0, 0.38 + 0.1 * sin(t * 1.4 - u * 18.0) + edge);
}
`,
  bar: `
uniform float value;
float field(float u, float v, float x, float y) {
  if (u > value) return mod(floor(u * 120.0), 3.0) < 0.5 ? 0.12 : 0.0;
  return 0.45 + 0.25 * u;
}
`,
  track: `
uniform float count;
uniform float states[48];
float field(float u, float v, float x, float y) {
  float n = max(1.0, count);
  float k = min(n - 1.0, floor(u * n));
  float loc = u * n - k;
  if (loc > 0.8) return 0.0;
  float st = 0.0;
  for (int i = 0; i < 48; i++) {
    if (abs(float(i) - k) < 0.5) st = states[i];
  }
  if (st > 1.5) return 0.62 + 0.25 * (1.0 - v);
  if (st > 0.5) return 0.3 + 0.32 * (0.5 + 0.5 * sin(t * 4.0 + k));
  bool edge = v < 0.2 || v > 0.8 || loc < 0.12 || loc > 0.68;
  return (edge && mod(x + y, 2.0) < 0.5) ? 0.2 : 0.0;
}
`,
  // A picture forming out of the agent's sky (@cyryx-orbit/ui sky/forming `formingField`, line by line): cells arrive
  // from the bottom-left with noise, deeper at the bottom; whole, it holds, fades and starts again (8 s). Drawn still
  // (t = 0: reduced motion, off screen) it is whole.
  forming: `
float field(float u, float v, float x, float y) {
  float deep = 0.16 + 0.44 * v;
  if (t < 0.001) return deep;
  float p = mod(t, 8.0) / 6.0;
  float d = (u + (1.0 - v)) / 2.0;
  float n = hash2(floor(u * 50.0), floor(v * 50.0)) * 0.16;
  float reveal = clamp((p - d + n) / 0.1, 0.0, 1.0);
  float o = p > 1.12 ? clamp(1.0 - (p - 1.12) / 0.2, 0.0, 1.0) : 1.0;
  return reveal * o * deep;
}
`,
  sweep: `
float field(float u, float v, float x, float y) {
  float c = mod(t * 0.32, 1.6) - 0.3;
  float d = u - c;
  return 0.08 + 0.5 * exp(-(d * d) / 0.035);
}
`,
  // `work` carries the sky at rest (its right end) over to the sweep that crosses the pill, with no cut between.
  pill: `
uniform float work;
float field(float u, float v, float x, float y) {
  float e = max(0.0, (u - 0.55) / 0.45);
  float rest = 0.55 * e * e * (0.8 + 0.2 * sin(v * 5.0 + t * 0.7));
  float p = mod(t * 0.42, 1.6) - 0.3;
  float d = u - p;
  float sweep = min(0.75, 0.32 * u * u * u + 0.5 * exp(-(d * d) / 0.02) * (0.5 + 0.5 * u)) + 0.04 * sin(v * 6.0 + t);
  return mix(rest, sweep, work);
}
`,
};

/** The full SkSL source of one drawing. */
export const shaderSource = (kind: DitherKind) =>
  `${PRELUDE}${FIELDS[kind]}${OVERLAID.has(kind) ? MAIN_OVERLAY : MAIN}`;

/**
 * The effort ramp (`drawEffort` of @cyryx-orbit/ui's EffortPixels, on the UI thread): one-pixel bars a pixel apart
 * climbing left to right in `steps` groups, filled up to `pos` in the agent's tone and breathing out of phase with
 * their neighbours, an ink column at the edge, the rest dotted. `t` in milliseconds, as there.
 */
export const EFFORT_SHADER = `
uniform float2 size;
uniform float px;
uniform float pos;
uniform float steps;
uniform float t;
uniform float4 fillTone;
uniform float4 tipTone;
uniform float4 inkTone;
uniform float4 offTone;

float hash2(float a, float b) {
  return fract(sin(a * 127.1 + b * 311.7) * 43758.5453);
}

float rampAt(float i, float cols, float rows) {
  return max(2.0, floor(2.0 + (rows - 3.0) * pow(i / (cols - 1.0), 1.15) + 0.5));
}

bool isGap(float i, float per) {
  float s = floor(i / per);
  return s < steps - 1.0 && i + 2.0 >= floor((s + 1.0) * per + 0.5);
}

bool isOn(float i, float cols) {
  return ((i + 0.5) / cols) * steps <= pos;
}

half4 main(float2 at) {
  float cols = floor(size.x / px);
  float rows = floor(size.y / px);
  float ox = floor((size.x - cols * px) / 2.0);
  float i = floor((at.x - ox) / px);
  float r = floor((size.y - at.y) / px);
  if (i < 0.0 || i >= cols || mod(i, 2.0) > 0.5) return half4(0.0);
  float per = cols / steps;
  if (isGap(i, per)) return half4(0.0);
  float h = rampAt(i, cols, rows);
  if (isOn(i, cols)) {
    float next = isGap(i + 2.0, per) ? i + 4.0 : i + 2.0;
    if (next >= cols || !isOn(next, cols)) {
      return r < min(rows, max(4.0, h + 2.0)) ? half4(inkTone) : half4(0.0);
    }
    h = min(rows, h + floor((sin(t / 380.0 - i * 0.45) + 1.0) * 0.5 + 0.5));
    if (r >= h) return half4(0.0);
    bool tip = r >= h - 1.0 || hash2(i + floor(t / 110.0), r) < 0.035;
    return half4(tip ? tipTone : fillTone);
  }
  if (r >= h || mod(r, 2.0) > 0.5) return half4(0.0);
  return half4(float4(offTone.rgb * 0.22, 0.22));
}
`;

/**
 * The trackpad's surface: a grid of dots that light up in the agent's color under each finger and along its trail,
 * and a ring that opens where it taps.
 */
export const TRACKPAD_SHADER = `
uniform float2 size;
uniform float gap;
uniform float4 dotTone;
uniform float4 glowTone;
uniform float2 a;
uniform float2 aTail;
uniform float2 b;
uniform float2 bTail;
uniform float on;
uniform float two;
uniform float2 ring;
uniform float ringT;

float spot(float2 p, float2 s, float2 e) {
  float2 d = e - s;
  float len = dot(d, d);
  float k = len < 0.001 ? 0.0 : clamp(dot(p - s, d) / len, 0.0, 1.0);
  return max(0.0, 1.0 - length(p - s - d * k) / 34.0);
}

half4 main(float2 at) {
  float2 c = (floor(at / gap) + 0.5) * gap;
  float2 d = abs(at - c);
  float glow = on * max(spot(c, a, aTail), two * spot(c, b, bTail));
  if (ringT >= 0.0 && ringT < 1.0) {
    float off = abs(length(c - ring) - ringT * 114.0);
    glow = max(glow, max(0.0, 1.0 - off / 12.0) * (1.0 - ringT));
  }
  bool lit = glow > 0.02;
  if (max(d.x, d.y) > (lit ? 1.5 + glow : 1.0)) return half4(0.0);
  float4 tone = lit ? glowTone : dotTone;
  float alpha = lit ? min(1.0, 0.25 + glow) : tone.a;
  return half4(float4(tone.rgb * alpha, alpha));
}
`;
