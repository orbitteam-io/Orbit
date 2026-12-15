/**
 * The painted Orbis (ADR 0280): every agent is one of seven painted worlds with a black glass face and two luminous
 * eyes, the same art as the site. The body is one picture; each eye is its own sprite on top, so the live loop
 * (live.ts) keeps every behaviour it had: the eyes blink, glance, change face, close in sleep and follow the gaze,
 * and the body breathes and hops. The agent's look still makes it its own (addendum of 2026-12-08): its world picks the
 * painted body, its color tints that body to its exact hue, its eyes set how its eyes rest; nothing is worn over
 * the painting (no accessory); Kepler's painting is Kepler's alone. The pictures are served by the web app (`/orbis/*`).
 * While they load the square stays empty (`drawOrbi`); only where no painting can ever come (tests, a worker, a
 * picture that failed) does the drawn planet stand in.
 */
import { type AgentOrbi, orbiOwnColor } from "@cyryx-orbit/tokens/look";
import type { Pose } from "./engine.js";
import { type AgentColorName, bodyFrame, gradientOf, hexToHsv, idlePose, isHexColor, mixHex } from "./engine.js";
import { drawLedEyes, type LedFace, type LedShape } from "./led-eyes";
import { ORBI_ART } from "./orbis-art";
import { drawPortraitBody, hasPortrait } from "./portrait";

/**
 * Every painted Orbi (addendum of 2026-12-08): the seven of the crew (Kepler, the navigator's alone, and six more) and
 * the fifty of the wider family (`orb-01`…`orb-50`), each its own body; the agent's look picks one.
 */
export type OrbiName = keyof typeof ORBI_ART;
export const ORBI_NAMES = Object.keys(ORBI_ART) as OrbiName[];
/** The seven of the crew, Kepler first. */
export const CREW_ORBIS: readonly OrbiName[] = ["kepler", "argo", "vega", "lyra", "orion", "nova", "cosmo"];

/**
 * Where each painting's body and eyes are, as fractions of its width (`ar`: height over width; the sphere's middle y
 * of its height). Measured by the cutter on the source art (`orbis-art.ts`).
 */
export const ORBI_META = Object.fromEntries(
  ORBI_NAMES.map((n) => {
    const a = ORBI_ART[n];
    return [
      n,
      {
        ar: a.ar,
        sphere: a.sphere as unknown as [number, number, number],
        reach: a.reach as unknown as [number, number, number, number],
        eyes: a.eyes as unknown as [number, number, number, number][],
      },
    ];
  }),
) as Record<
  OrbiName,
  {
    ar: number;
    sphere: [number, number, number];
    reach: [number, number, number, number];
    eyes: [number, number, number, number][];
  }
>;

/** Whether a name is one of the paintings (a stored look may carry anything). */
export const isOrbiName = (v: unknown): v is OrbiName => typeof v === "string" && Object.hasOwn(ORBI_ART, v);

/** Each world's glow, for halos, names and lit floors. */
export const ORBI_GLOW: Record<OrbiName, string> = {
  ...(Object.fromEntries(ORBI_NAMES.map((n) => [n, ORBI_ART[n].glow])) as Record<OrbiName, string>),
  kepler: "#4fd6e8",
  argo: "#5b8cff",
  vega: "#b75bff",
  lyra: "#3fe0b8",
  orion: "#7a6bff",
  nova: "#ff6b9a",
  cosmo: "#c9d3e6",
};

/**
 * What picks and tints a painting: an agent's look, or its color alone. `navigator` marks Kepler (the workspace's right
 * hand): its painting is never anyone else's.
 */
export interface OrbiLook {
  name?: string;
  color?: string | readonly [string, string];
  world?: string;
  eyes?: string;
  accessory?: string;
  /** The painted Orbi it wears, picked in the look editor; any but Kepler's. */
  portrait?: number;
  orbi?: string;
  navigator?: boolean;
}
type LookArg = string | readonly [string, string] | OrbiLook | undefined;
const lookOf = (v: LookArg): OrbiLook =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as OrbiLook) : { color: v as OrbiLook["color"] };

/** The body each preset color starts from when its look names no world. Kepler's is never one of them. */
const OF_COLOR: Record<string, OrbiName> = {
  teal: "argo",
  sky: "argo",
  violet: "vega",
  green: "lyra",
  indigo: "orion",
  rose: "nova",
  amber: "nova",
  graphite: "cosmo",
};

/** The body each world wears: the 22 worlds spread over the six paintings that are not Kepler's. */
const OF_WORLD: Record<string, OrbiName> = {
  ring: "argo",
  bands: "vega",
  moon: "cosmo",
  ice: "lyra",
  giant: "orion",
  twin: "nova",
  ocean: "argo",
  lava: "nova",
  desert: "nova",
  storm: "argo",
  crystal: "lyra",
  double: "orion",
  swirl: "vega",
  spots: "lyra",
  clouds: "argo",
  volcano: "nova",
  canyon: "cosmo",
  halo: "vega",
  comet: "orion",
  asteroid: "cosmo",
  pearl: "lyra",
  nebula: "vega",
};

/** Each painting's own hue (cosmo is grey and takes none): a tint turns it from there to the look's color. */
const NATIVE_HUE: Record<OrbiName, number | null> = {
  ...(Object.fromEntries(ORBI_NAMES.map((n) => [n, ORBI_ART[n].hue])) as Record<OrbiName, number | null>),
  kepler: 173,
  argo: 222,
  vega: 282,
  lyra: 166,
  orion: 248,
  nova: 338,
  cosmo: null,
};

/** The painting nearest a custom color, by hue (grey for an unsaturated one), among those that are not Kepler's. */
const HUES: [number, OrbiName][] = [
  [0, "nova"],
  [166, "lyra"],
  [222, "argo"],
  [248, "orion"],
  [282, "vega"],
  [338, "nova"],
  [360, "nova"],
];

/** Which painted Orbi an agent is: Kepler's own, its world's, or its color's. */
export function orbiOf(v?: LookArg): OrbiName {
  const look = lookOf(v);
  if (look.navigator) return "kepler";
  // A body picked in the editor is worn as painted; Kepler's never.
  if (isOrbiName(look.orbi) && look.orbi !== "kepler") return look.orbi;
  const ofWorld = look.world ? OF_WORLD[look.world] : undefined;
  if (ofWorld) return ofWorld;
  const color = look.color;
  if (!color || typeof color !== "string") return "argo";
  const preset = OF_COLOR[color];
  if (preset) return preset;
  if (!isHexColor(color)) return "argo";
  const [h, sat, val] = hexToHsv(color);
  if (sat < 0.18 || val < 0.2) return "cosmo";
  let best: OrbiName = "argo";
  let gap = 999;
  for (const [hue, name] of HUES) {
    const d = Math.abs(h - hue);
    if (d < gap) {
      gap = d;
      best = name;
    }
  }
  return best;
}

/**
 * The filter that turns a painting to the look's own color: the hue moved from the painting's to the color's exact
 * one, so two colors never come out the same. None for Kepler, for a grey body or a grey color, or when they already
 * match.
 */
export function orbiTint(v?: LookArg): string | null {
  const look = lookOf(v);
  const name = orbiOf(look);
  // A body picked by name keeps its own colors while the look's color is its own (what picking it sets); a color
  // picked after it tints it like any other.
  const picked = !look.navigator && isOrbiName(look.orbi) && look.orbi !== "kepler" ? look.orbi : null;
  if (picked && (!look.color || String(look.color).toLowerCase() === orbiOwnColor(picked as AgentOrbi))) return null;
  const native = NATIVE_HUE[name];
  if (native === null || !look.color || typeof look.color !== "string") return null;
  const hex = isHexColor(look.color) ? look.color : gradientOf(look.color as AgentColorName)[0];
  const [h, sat] = hexToHsv(hex);
  if (sat < 0.15) return "saturate(0.15) brightness(1.08)";
  let d = h - native;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  if (Math.abs(d) < 6) return null;
  return `hue-rotate(${Math.round(d)}deg)`;
}

/**
 * Each Orbi's own ways at rest (ADR 0280): the faces it makes now and then, how often (seconds), and how it moves.
 * Kepler the navigator looks around, curious; Argo is cheerful and quick; Vega dreams in stars; Lyra is warm; Orion is
 * calm; Nova is playful and bouncy; Cosmo takes it easy. At work every Orbi is serious alike.
 */
export interface OrbiWay {
  faces: NonNullable<Pose["expression"]>[];
  every: number;
  /** A little bounce while glad. */
  bounce?: boolean;
  /** How far it looks around (1 as usual). */
  wander?: number;
}
/**
 * The wider family's ways, each its own: a mix of faces drawn from the Orbi's number, so no two of them react alike
 * (some cheerful and bouncy, some dreamy, some calm), at their own pace.
 */
const FACE_POOL: NonNullable<Pose["expression"]>[] = [
  "happy",
  "wink",
  "star",
  "heart",
  "curious",
  "surprised",
  "closed",
  "dizzy",
  "cross",
];
function familyWay(name: string): OrbiWay {
  const h = [...name].reduce((v, c) => Math.imul(v ^ (c.codePointAt(0) ?? 0), 16777619) >>> 0, 2166136261);
  const faces: NonNullable<Pose["expression"]>[] = ["happy"];
  for (let i = 0; i < 4; i++) faces.push(FACE_POOL[(h >>> (i * 4)) % FACE_POOL.length] ?? "happy");
  return {
    faces,
    every: 7 + ((h >>> 20) % 10),
    ...((h >>> 24) % 3 === 0 ? { bounce: true } : {}),
    wander: 0.6 + ((h >>> 26) % 7) / 10,
  };
}

export const ORBI_WAYS: Record<OrbiName, OrbiWay> = {
  ...(Object.fromEntries(ORBI_NAMES.map((n) => [n, familyWay(n)])) as Record<OrbiName, OrbiWay>),
  kepler: { faces: ["happy", "curious", "wink", "star", "happy"], every: 10, wander: 1.25 },
  argo: { faces: ["happy", "wink", "surprised", "dizzy", "happy"], every: 8, bounce: true },
  vega: { faces: ["star", "happy", "closed", "heart"], every: 11, wander: 0.8 },
  lyra: { faces: ["heart", "happy", "closed", "wink", "happy"], every: 11 },
  orion: { faces: ["closed", "happy", "curious", "surprised"], every: 15, wander: 0.7 },
  nova: { faces: ["wink", "heart", "happy", "star", "cross"], every: 7, bounce: true, wander: 1.15 },
  cosmo: { faces: ["closed", "happy", "curious", "closed", "star"], every: 16, wander: 0.6 },
};

/** The ways of the Orbi an agent's color draws. */
export const orbiWayOf = (look?: LookArg): OrbiWay => ORBI_WAYS[orbiOf(look)];

/** At rest, in the Orbi's own ways (`ORBI_WAYS`): its faces, how often, how far it looks round, a bounce when glad. */
export function restPose(t: number, seed: number, way: OrbiWay): Pose {
  const pose: Pose = idlePose(t, seed, { every: way.every, expressions: way.faces });
  if (way.wander && pose.turn) pose.turn = [pose.turn[0] * way.wander, pose.turn[1] * way.wander];
  if (way.bounce && (pose.expression === "happy" || pose.expression === "heart"))
    pose.squash = Math.sin(t * 9 + seed) * 0.45;
  return pose;
}

/** One Orbi's three pictures: on the web `HTMLImageElement`s, on the phone the images its own canvas draws. */
export type OrbiStyle = "space" | "dots";
export type SpriteName = OrbiName | "atlas" | "sol";
export const DEFAULT_ORBI_STYLE = "dots" as const;
let style: OrbiStyle = DEFAULT_ORBI_STYLE;
export function getOrbiStyle(): OrbiStyle {
  return style;
}
export function setOrbiStyle(next: OrbiStyle) {
  if (next === style) return;
  style = next;
  paintedLoaded();
}

// Body, visor centre and eye scale in the approved square artwork. No agent record is rewritten.
const family = {
  kepler: [50, 47, 1],
  nova: [50, 53, 1],
  orion: [37, 64, 0.83],
  cosmo: [39, 67, 0.71],
  lyra: [50, 56, 1],
  argo: [50, 50, 1],
  vega: [50, 56, 1],
  atlas: [50, 50, 1],
  sol: [50, 50, 0.9],
} as const;
// Optical centres on the 192 px Dots bodies, inside the lenses for Atlas.
const dotsEyes = {
  kepler: [88, 114, 101],
  nova: [83, 108, 104],
  orion: [52, 78, 128],
  cosmo: [82, 107, 112],
  lyra: [76, 102, 100],
  argo: [75, 102, 92],
  vega: [88, 114, 80],
  atlas: [76, 111, 79],
  sol: [73, 101, 78],
} as const;
export type FamilyName = keyof typeof family;
export function isFamilyName(name: string): name is FamilyName {
  return Object.hasOwn(family, name);
}
export function spriteName(v?: LookArg): SpriteName {
  const look = lookOf(v);
  if (look.navigator) return "kepler";
  if (!look.orbi && !look.world) {
    const id = look.name?.trim().toLowerCase();
    if (id && isFamilyName(id) && id !== "kepler") return id;
  }
  return orbiOf(v);
}

export type Sprites = {
  family?: FamilyName;
  style?: OrbiStyle;
  body: CanvasImageSource;
  /** Painted eye sprites; without them the eyes are drawn as light (`led-eyes.ts`), as every Orbi's are now. */
  eyes?: [CanvasImageSource, CanvasImageSource];
  /**
   * Every face of the same digital eyes, one sheet per eye with a cell per `EYE_FACES` entry, side by side: each eye's
   * lit ring carried along a new line (an arch, a heart, a star…) from its own pixels, so every reaction stays the
   * painting's own eye. `cells` is one cell's size in each sheet's pixels (the two eyes differ).
   */
  faces?: { sheets: [CanvasImageSource, CanvasImageSource]; cells: [[number, number], [number, number]] };
};

/** The cells of an eye's sheet of faces, in order (`*-eyeN-faces.webp`). */
export const EYE_FACES = [
  "open",
  "glad",
  "closed",
  "heart",
  "star",
  "spiral",
  "wide",
  "angry",
  "sad",
  "squeeze",
  "half",
  "left",
  "right",
] as const;
export type EyeFace = (typeof EYE_FACES)[number];
const cache = new Map<string, { ready: boolean; sprites: Sprites } | null>();
const listeners = new Set<() => void>();

/** Called once whenever a painting finishes loading (the live loop redraws). */
export function onPaintedReady(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Where the paintings are served: the web app's `/orbis/` unless a page says otherwise (`setPaintedBase`). */
let base = "/orbis/";
export function setPaintedBase(url: string) {
  base = url.endsWith("/") ? url : `${url}/`;
}

/** The small set (256 px wide) for avatars, the large one for scenes. */
export type PaintedSize = "s" | "l";

export function paintedUrl(name: SpriteName, size: PaintedSize = "s", eye?: 0 | 1, faces = false): string {
  if (isFamilyName(name) && eye === undefined && !faces) {
    return style === "dots" ? `${base}dots/${name}-s-body.webp` : `${base}space/${name}-${size}-body.webp`;
  }
  return `${base}${name}-${size}${eye === undefined ? "" : `-eye${eye}`}${faces ? "-faces" : ""}.webp`;
}

/**
 * Where the pictures come from when the page has no `Image` (the phone, which bundles them and draws them on its own
 * canvas): null until that Orbi's pictures are in. Set once at start; `paintedLoaded` tells the faces to redraw.
 */
/** A loader answers the sprites, null while they load, or false when they never will (a picture that failed). */
type PaintedLoader = (name: SpriteName, size: PaintedSize) => Sprites | null | false;
let loader: PaintedLoader | null = null;
export function setPaintedLoader(fn: PaintedLoader | null) {
  loader = fn;
  cache.clear();
}
/** A loader's pictures came in: every face redraws with them. */
export function paintedLoaded() {
  cache.clear();
  for (const fn of listeners) fn();
}

/** The sprites of one Orbi, loading them the first time; null until all three are in (or where there is no Image). */
export function paintedSprites(name: SpriteName, size: PaintedSize = "s", celestial = false): Sprites | null {
  if (style === "dots" && isFamilyName(name)) size = "s";
  if (loader) return celestial ? null : loader(name, size) || null;
  const key = `${celestial ? "celestial/" : ""}${name}-${size}`;
  const have = cache.get(key);
  if (have !== undefined) return have?.ready ? have.sprites : null;
  if (typeof Image !== "function") {
    cache.set(key, null);
    return null;
  }
  const make = (url: string): HTMLImageElement => {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    return img;
  };
  const body = make(celestial ? `${base}${key}.webp` : paintedUrl(name, size));
  // The body alone: the eyes are drawn as light over its visor.
  const sprites: Sprites = isFamilyName(name) && !celestial ? { body, family: name, style } : { body };
  const entry = { ready: false, sprites };
  cache.set(key, entry);
  body.addEventListener(
    "load",
    () => {
      entry.ready = true;
      for (const fn of listeners) fn();
    },
    { once: true },
  );
  // A picture that never comes keeps the drawn planet.
  body.addEventListener(
    "error",
    () => {
      if (cache.get(key) !== entry) return;
      cache.set(key, null);
      for (const fn of listeners) fn();
    },
    { once: true },
  );
  return null;
}

/**
 * Whether this color's painting is still on its way: the square then stays empty rather than showing the drawn planet
 * for a moment. False where no painting can come (no `Image` and no loader, or its pictures failed).
 */
export function paintedPending(color?: LookArg, size: PaintedSize = "s"): boolean {
  if (hasPortrait(lookOf(color))) return false;
  const name = spriteName(color);
  if (style === "dots" && isFamilyName(name)) size = "s";
  if (loader) return loader(name, size) === null;
  if (typeof Image !== "function") return false;
  const have = cache.get(`${name}-${size}`);
  if (have === null) return false;
  if (have === undefined) paintedSprites(name, size);
  return cache.get(`${name}-${size}`) !== null && !paintedReady(color);
}

/**
 * Resolves once these colors' paintings are in, or can't come, or after `ms`: a picture drawn once (an icon, the team
 * photo) waits for them so it never keeps an empty square or the drawn planet by mistake.
 */
export function whenPainted(colors: readonly LookArg[], size: PaintedSize = "s", ms = 4000): Promise<void> {
  const waiting = () => colors.some((c) => paintedPending(c, size));
  if (!waiting()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = onPaintedReady(() => {
      if (waiting()) return;
      stop();
      clearTimeout(timer);
      resolve();
    });
    const timer = setTimeout(() => {
      stop();
      resolve();
    }, ms);
  });
}

/** Whether this color's painting is in: it carries its own glow, so the drawn halo stays off. */
export function paintedReady(color?: LookArg, size: PaintedSize = "s"): boolean {
  if (hasPortrait(lookOf(color))) return true;
  return paintedSprites(spriteName(color), size) !== null;
}

/** How open each eye is (1 open, about 0.08 shut) and how much of its top a happy squint hides (0..0.5). */
export interface Lids {
  /** How open each eye is (1 open, about 0.08 shut). */
  lid: [number, number];
  /** How much of its top an angry squint hides (0..0.5). */
  squint: number;
  widen: number;
  /** How far a smiling cheek pushes up under each eye (0 none, 1 a glad crescent when there is no sheet of faces). */
  cheek: number;
  /** Each eye's face from its sheet (`EYE_FACES`); none keeps the open eye with its lids. */
  face?: [EyeFace, EyeFace];
}

/**
 * The eyes for a pose, always the painting's own digital eyes. At rest an Orbi looks content (its cheeks push the
 * eyes up a little); at work it is serious; every reaction has a face of its own made from the same eyes (glad arches,
 * hearts, stars, spirals, wide open, angry or sad lids, a squeeze, a level lid at work, a glance aside), with lids
 * and a squint as the fallback. The paintings carry no brows: a fixed brow over every face read as cross.
 */
export function eyeLids(pose: Pose, sleeping: boolean, working = false): Lids {
  const base = (lid: [number, number], more: Partial<Lids> = {}): Lids => ({
    lid,
    squint: 0,
    widen: 1,
    cheek: 0,
    ...more,
  });
  if (sleeping) return base([0.1, 0.1], { face: ["closed", "closed"] });
  if (pose.blink) return base([0.08, 0.08]);
  switch (pose.expression) {
    case "happy":
      return base([1, 1], { cheek: 1, face: ["glad", "glad"] });
    case "heart":
      return base([1, 1], { cheek: 1, face: ["heart", "heart"] });
    case "star":
      return base([1, 1], { widen: 1.1, cheek: 0.3, face: ["star", "star"] });
    case "angry":
      return base([0.72, 0.72], { squint: 0.3, face: ["angry", "angry"] });
    case "sad":
      return base([0.8, 0.8], { face: ["sad", "sad"] });
    case "cross":
      return base([0.12, 0.12], { face: ["squeeze", "squeeze"] });
    case "dizzy":
      return base([0.9, 0.9], { face: ["spiral", "spiral"] });
    case "wink":
      return base([1, 0.08], { cheek: 0.5, face: ["open", "glad"] });
    case "closed":
      return base([0.1, 0.1], { face: ["closed", "closed"] });
    case "surprised":
      return base([1, 1], { widen: 1.12, face: ["wide", "wide"] });
    case "focus":
      return base([0.62, 0.62], { face: ["half", "half"] });
    case "curious":
      return base([1, 0.78], { widen: 1.04 });
    default:
      if (pose.writing) return base([0.55, 0.55], { face: ["half", "half"] });
      if (working) return base([0.9, 0.9], { face: ["half", "half"] });
      // A glance aside: the eyes' insides slide over while their rings stay, as a painted eye swaps its picture.
      if (Math.abs(pose.look?.[0] ?? 0) > 0.05) {
        const side = (pose.look?.[0] ?? 0) < 0 ? "left" : "right";
        return base([1, 1], { cheek: 0.3, face: [side, side] });
      }
      return base([1, 1], { cheek: 0.3 });
  }
}

const now = () => (typeof performance === "object" ? performance.now() : Date.now()) / 1000;

export interface PaintedOptions {
  name?: string;
  color?: string;
  /** The rest of the agent's look: its world picks the body, its eyes how they rest (the accessory is never drawn on a painting). */
  world?: string;
  /** The painted Orbi picked in the look editor. */
  portrait?: number;
  orbi?: string;
  eyes?: string;
  accessory?: string;
  /** Kepler (the right hand): its own painting, never tinted. */
  navigator?: boolean;
  pose?: Pose;
  sleeping?: boolean;
  /** At work (thinking or writing): serious, the eyes level. */
  working?: boolean;
  size?: PaintedSize;
}

/**
 * Draws a painted Orbi on the drawn planet's square (x, y, side `s`): its sphere fills the body's circle, its ring
 * reaches past it, its eyes are open, shut, squinting or turned as `pose` says, and it breathes with the pose's squash.
 * Returns false while the pictures load (`drawOrbi` then leaves the square empty).
 */
export function drawPainted(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  o: PaintedOptions,
): boolean {
  if (hasPortrait(o)) {
    const pose = o.pose ?? {};
    const frame = bodyFrame(pose);
    const { lid, squint, widen, cheek, face } = restingEyes(eyeLids(pose, !!o.sleeping, !!o.working), o.eyes, pose);
    const [tx, ty] = pose.turn ?? [0, 0];
    const [lx, ly] = pose.look ?? [0, 0];
    const eye = (sign: number) => ({
      x: 50 + sign * 9 + tx * 2 + lx * 7,
      y: 53 + ty * 2 + ly * 5 - squint * 1.2,
      w: 5.6,
      h: 10,
    });
    const shape = (i: 0 | 1): LedShape =>
      face ? (face[i] as LedShape) : cheek >= 0.75 ? "glad" : pose.expression === "dizzy" ? "spiral" : "open";
    ctx.save();
    ctx.translate(x + s / 2, y + s);
    ctx.scale((s * frame.sx) / 100, (s * frame.sy) / 100);
    ctx.translate(-50, -100);
    drawPortraitBody(ctx, o.portrait, style === "space", s);
    drawLedEyes(ctx, [eye(-1), eye(1)], {
      ink: style === "dots" ? "#111322" : undefined,
      face: ledFaceOf("cap", o.eyes),
      shape: [shape(0), shape(1)],
      lid,
      widen,
      t: now(),
    });
    ctx.restore();
    return true;
  }
  const name = orbiOf(o);
  // Past about 200 device pixels the large set keeps it sharp.
  const id = spriteName(o);
  const sprites = paintedSprites(id, o.size ?? (s > 200 ? "l" : "s")) ?? paintedSprites(id, "s");
  if (!sprites) return false;
  const model = sprites.family && family[sprites.family];
  const m = ORBI_META[name];
  const pose = o.pose ?? {};
  const frame = bodyFrame(pose);
  // The sphere fills 90% of the body's circle, so the face reads at every size, unless its ring reaches further: then
  // the whole painting, ring included, is fitted inside the square, so no orbit is ever cut (owner, 2026-12-08).
  const [rx0, ry0, rx1, ry1] = m.reach;
  const room = (s / 2) * 0.96;
  const w = model
    ? s
    : Math.min(
        (s * 0.9) / (2 * m.sphere[2]),
        room / Math.max(m.sphere[0] - rx0, rx1 - m.sphere[0]),
        room / (m.ar * Math.max(m.sphere[1] - ry0, ry1 - m.sphere[1])),
      );
  const h = model ? s : w * m.ar;
  const cx = x + s / 2;
  const cy = y + s / 2;
  // x, width and the sphere's radius are fractions of the painting's width; y and height of its height.
  const left = model ? x : cx - m.sphere[0] * w;
  const top = model ? y : cy - m.sphere[1] * h;
  ctx.save();
  // A pixel scene turns smoothing off for its cells; a painting is smoothed or its edges break into stairs.
  ctx.imageSmoothingEnabled = true;
  ctx.translate(cx, y + s);
  ctx.scale(frame.sx, frame.sy);
  ctx.translate(-cx, -(y + s));
  // The body in the look's own color: its painting's hue turned to the color's exact one.
  const tint = "filter" in ctx && (!model || (o.color && isHexColor(o.color) && !o.navigator)) ? orbiTint(o) : null;
  if (tint) ctx.filter = tint;
  ctx.drawImage(sprites.body, left, top, w, h);
  if (tint) ctx.filter = "none";
  const dots = sprites.style === "dots" && sprites.family ? dotsEyes[sprites.family] : undefined;
  const lids = restingEyes(eyeLids(pose, o.sleeping === true, o.working === true), o.eyes, pose);
  const { lid, squint, widen, cheek, face } = lids;
  const [tx, ty] = pose.turn ?? [0, 0];
  const [lx, ly] = pose.look ?? [0, 0];
  const dx = (tx * 0.03 + lx * 0.25) * s;
  const dy = (ty * 0.02 + ly * 0.2) * s;
  if (!sprites.eyes) {
    // The eyes as light over the visor: the Orbi's own kind of eye at rest, a shape of its own for every reaction.
    const at = (e: [number, number, number, number]) => ({
      x: left + (e[0] + e[2] / 2) * w + dx,
      y: top + (e[1] + e[3] / 2) * h + dy - squint * 0.012 * s,
      w: e[2] * w,
      h: e[3] * h,
    });
    const [e0, e1] = m.eyes;
    if (e0 && e1) {
      const ledFace = ledFaceOf(model ? "cap" : ORBI_ART[name].face, o.eyes);
      const shapeOf = (i: 0 | 1): LedShape => {
        if (face) return face[i] as LedShape;
        if (cheek >= 0.75) return "glad";
        if (pose.expression === "dizzy") return "spiral";
        return "open";
      };
      const eye = (sign: number) => {
        if (dots) {
          const unit = s / 192;
          const maxMove = unit * 4;
          const clampMove = (d: number) => Math.max(-maxMove, Math.min(maxMove, d * 0.52));
          return {
            x: x + dots[sign < 0 ? 0 : 1] * unit + clampMove(dx),
            y: y + dots[2] * unit + clampMove(dy),
            w: 9.6 * unit,
            h: 15 * unit,
          };
        }
        if (!model) return at(sign < 0 ? e0 : e1);
        const [u, v, k] = model;
        const unit = (s * k) / 100;
        return {
          x: x + (s * u) / 100 + sign * 8 * unit + dx * k * 0.55,
          y: y + (s * v) / 100 + dy * k * 0.45,
          w: 5.8 * unit,
          h: 13.8 * unit,
        };
      };
      drawLedEyes(ctx, [eye(-1), eye(1)], {
        ink: dots ? "#111322" : undefined,
        face: ledFace,
        shape: [shapeOf(0), shapeOf(1)],
        lid,
        widen,
        glow: ORBI_GLOW[name],
        t: now(),
      });
    }
  }
  const eyeSprites = sprites.eyes;
  if (eyeSprites)
    m.eyes.forEach((e, i) => {
      const img = eyeSprites[i as 0 | 1];
      // A face from the sheet is drawn at the eye's own size: its shape already says how wide or narrow it is.
      const cellOf = face && sprites.faces ? EYE_FACES.indexOf(face[i as 0 | 1]) : -1;
      const ew = e[2] * w * (cellOf > 0 ? 1 : widen);
      const eh = e[3] * h * (cellOf > 0 ? 1 : widen);
      const ex = left + (e[0] + e[2] / 2) * w + dx;
      // The lid closes toward a point a little under the eye's middle, as on the site.
      const ey = top + (e[1] + e[3] * 0.55) * h + dy - squint * 0.012 * s;
      const open = lid[i] ?? 1;
      ctx.save();
      ctx.translate(ex, ey);
      // Dizzy: the eyes roll round; angry: the inner corners drop (each eye's clip tilts toward the nose).
      if (pose.expression === "dizzy") ctx.rotate(now() * (i ? -5 : 5));
      // A reaction: the painting's own digital eye in that face's shape (its cell of the sheet), in the eye's place.
      if (cellOf > 0 && sprites.faces) {
        const [cw, ch] = sprites.faces.cells[i as 0 | 1];
        // The spiral turns about the eye's middle; the rest sit where the eye sits.
        const oy = pose.expression === "dizzy" ? -eh / 2 : -eh * 0.55;
        ctx.drawImage(sprites.faces.sheets[i as 0 | 1], cellOf * cw, 0, cw, ch, -ew / 2, oy, ew, eh);
        ctx.restore();
        return;
      }
      ctx.scale(1, open);
      if (cheek > 0 && pose.expression !== "dizzy") {
        // A smiling cheek: the eye's lower edge rises in a curve, the eye reads glad.
        const top = -eh * 0.55;
        const lowEdge = eh * 0.45 - eh * cheek * 0.62;
        ctx.beginPath();
        ctx.moveTo(-ew / 2, top - eh);
        ctx.lineTo(ew / 2, top - eh);
        ctx.lineTo(ew / 2, lowEdge + eh * 0.18);
        ctx.quadraticCurveTo(0, lowEdge - eh * 0.34, -ew / 2, lowEdge + eh * 0.18);
        ctx.closePath();
        ctx.clip();
      }
      if (squint > 0) {
        ctx.beginPath();
        if (pose.expression === "angry") {
          const inner = i === 0 ? 1 : -1;
          ctx.moveTo(-ew / 2, -eh * 0.55 + eh * squint * (inner > 0 ? 0.2 : 1.6));
          ctx.lineTo(ew / 2, -eh * 0.55 + eh * squint * (inner > 0 ? 1.6 : 0.2));
          ctx.lineTo(ew / 2, eh);
          ctx.lineTo(-ew / 2, eh);
          ctx.closePath();
        } else ctx.rect(-ew / 2, -eh * 0.55 + eh * squint, ew, eh);
        ctx.clip();
      }
      ctx.drawImage(img, -ew / 2, -eh * 0.55, ew, eh);
      ctx.restore();
    });
  // A painted Orbi wears nothing over its painting: the drawn planet's accessories (halo, antenna, rays, waves, moon,
  // rocket…) are not part of any Orbi's own design, so the look's accessory stays stored but is never drawn here
  // (ADR 0280, owner 2026-12-08).
  ctx.restore();
  return true;
}

/** The kind of eye an Orbi rests in: its own as painted, or the look's (dots and wide stay capsules). */
function ledFaceOf(own: string, eyes: string | undefined): LedFace {
  if (eyes === "happy") return "arc";
  if (eyes === "dots" || eyes === "wide") return "cap";
  return own as LedFace;
}

/**
 * How the look's eyes rest when no reaction holds them (round as painted): wide a little larger, dots a little
 * smaller, sleepy half shut, happy with the glad cheek. A reaction's own face from the sheet always wins.
 */
export function restingEyes(l: Lids, eyes: string | undefined, pose: Pose): Lids {
  if (!eyes || eyes === "round" || l.face || pose.blink) return l;
  switch (eyes) {
    case "wide":
      return { ...l, widen: l.widen * 1.14 };
    case "dots":
      return { ...l, widen: l.widen * 0.76 };
    case "sleepy":
      return { ...l, lid: [Math.min(l.lid[0], 0.58), Math.min(l.lid[1], 0.58)] };
    case "happy":
      return { ...l, cheek: Math.max(l.cheek, 0.75) };
    default:
      return l;
  }
}

/**
 * An Orbi wherever one is drawn: its painting; nothing while the painting is on its way (never a flash of the earlier
 * drawn look); the drawn planet (`fallback`, the engine's own options) only where no painting can come.
 */
export function drawOrbi(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  s: number,
  o: PaintedOptions,
  fallback: () => void,
): boolean {
  if (drawPainted(ctx, x, y, s, o)) return true;
  if (!paintedPending(o, o.size ?? (s > 200 ? "l" : "s"))) fallback();
  return false;
}

/**
 * The night a framed painted Orbi sits on (a tile, an app icon): its own color glowing faintly in the middle of a deep
 * night, smooth like the painting, never the pixel sky of the drawn look.
 */
export function paintedTile(ctx: CanvasRenderingContext2D, s: number, color?: string, x = 0, y = 0) {
  const [c1] = gradientOf(color as AgentColorName | undefined);
  const g = ctx.createRadialGradient(x + s / 2, y + s * 0.46, 0, x + s / 2, y + s / 2, s * 0.72);
  g.addColorStop(0, mixHex(c1, "#070b16", 0.55));
  g.addColorStop(1, "#070b16");
  ctx.fillStyle = g;
  ctx.fillRect(x, y, s, s);
}
