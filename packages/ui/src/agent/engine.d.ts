/** Types for engine.js (plain JavaScript so plain HTML pages can import it as is). */

export type AgentPresetColor = "sky" | "indigo" | "violet" | "rose" | "amber" | "green" | "teal" | "graphite";
/** A custom agent color, "#rrggbb". */
export type HexColor = `#${string}`;
/** A preset or a custom color. */
export type AgentColorName = AgentPresetColor | HexColor;
export type EyeStyle = "round" | "dots" | "wide" | "happy" | "sleepy";
export type EyeKind = "pill" | "arc" | "lid" | "cup" | "spiral" | "heart" | "star" | "cross" | "ring" | "slant";
export type Expression =
  | "closed"
  | "happy"
  | "dizzy"
  | "heart"
  | "star"
  | "cross"
  | "surprised"
  | "angry"
  | "sad"
  | "wink"
  | "focus"
  | "curious";

export interface EyeShape {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: EyeKind;
  /** 0 = left eye, 1 = right eye. */
  side: number;
}

export interface Pose {
  writing?: boolean;
  blink?: boolean;
  /** [dx, dy] in fractions of the body. */
  look?: [number, number];
  /** Pseudo-3D head turn, each in -1..1. */
  turn?: [number, number];
  /** Breath: -1..1 (squash and stretch). */
  squash?: number;
  /** A passing expression that replaces the eye style. */
  expression?: Expression;
}

export interface BodyFrame {
  sx: number;
  sy: number;
  dx: number;
  /** Accessories' parallax shift, in body fractions. */
  head: [number, number];
}

export interface DrawAgentOptions {
  color?: AgentColorName;
  eyes?: EyeStyle;
  pose?: Pose;
  cells?: number;
  deep?: boolean;
  progress?: number;
  withEyes?: boolean;
  /** Its world (one of AGENT_WORLDS); without it, its color's. */
  world?: string;
  /**
   * The satellite on its orbit: where (radians, see satelliteAt), its color, a waiting ping (0..1) and a trail of
   * fading copies behind it at work (0 none, about 1 writing).
   */
  satellite?: { angle?: number; color: string; ping?: number; trail?: number };
  /** Turns the surface by this much of the body's width (a slow sway reads as the planet spinning). */
  spin?: number;
  /** Slides the texture (clouds, ground) round the world by this much of its width: the world turning. */
  drift?: number;
  /** Draws on the body in its own space (0..s), e.g. accessories. */
  after?: (ctx: Ctx2D, s: number, frame: BodyFrame) => void;
}

/** The 2D context subset the engine draws with (the phone app adapts React Native Skia to it). */
export type Ctx2D = Pick<
  CanvasRenderingContext2D,
  | "save"
  | "restore"
  | "beginPath"
  | "roundRect"
  | "clip"
  | "fillRect"
  | "fill"
  | "stroke"
  | "ellipse"
  | "fillStyle"
  | "strokeStyle"
  | "lineWidth"
  | "lineCap"
  | "lineJoin"
  | "translate"
  | "scale"
  | "rotate"
  | "moveTo"
  | "lineTo"
  | "bezierCurveTo"
  | "quadraticCurveTo"
  | "closePath"
>;

export const AGENT_GRADIENTS: Record<AgentPresetColor, [string, string]>;
export const DEFAULT_SKY: [string, string];
export function drawnKey(color?: AgentColorName | string): string;
export function setSkyColors(pair: readonly [string, string] | null): void;
/** A [top, bottom] pair drawn as is, as a named color resolves to one. */
export type SkyPair = readonly [string, string];
export const EYE_COLOR: string;
export const BODY_RADIUS: number;
export const BODY_CUT: number;
export const EYE_X: [number, number];
export const EYE_STYLES: Record<EyeStyle, { w: number; h: number; cy: number; kind?: EyeKind }>;
export const WRITING_EYE: { w: number; h: number; cy: number };
export const EXPRESSIONS: Record<
  Expression,
  { w: number; h: number; cy: number; kind: EyeKind; right?: { w: number; h: number; cy: number; kind: EyeKind } }
>;
export function idlePose(
  t: number,
  seed?: number,
  opts?: { active?: boolean; expressions?: Expression[]; every?: number },
): { turn: [number, number]; blink: boolean; squash: number; expression?: Expression };
export function bodyFrame(pose?: Pose): BodyFrame;

export function rgbOf(hex: string): [number, number, number];
export function mixHex(a: string, b: string, k: number): string;
export function isHexColor(v: unknown): v is HexColor;
export function colorKey<T extends string>(color: T): T extends HexColor ? "custom" : T;
export function hexToHsv(hex: string): [number, number, number];
export function hsvToHex(h: number, s: number, v: number): string;
export function luminance(hex: string): number;
export function contrastOf(a: string, b: string): number;
export function mentionTone(color?: AgentColorName | string, dark?: boolean): { background: string; ink: string };
export function customGradient(hex: string): [string, string];
export function nearestPreset(color: string): AgentColorName;
export function pickerStart(color?: string): string;
export function gradientOf(color?: AgentColorName | string | SkyPair): [string, string];
export function bodyTones(color?: AgentColorName | string | SkyPair, deep?: boolean): string[];
export function spriteBody(color?: AgentColorName | string): string;
export function ditherCells(px: number): number;
export function inBody(u: number, v: number): boolean;
export function bodyPath(x?: number, y?: number, s?: number): string;
export function toneAt(x: number, y: number, n: number, turn?: [number, number]): number;
export function bodySvg(color: AgentColorName | string | SkyPair | undefined, n: number, deep?: boolean): string;
export function eyeShapes(style?: EyeStyle | string, pose?: Pose): EyeShape[];
export function drawEyes(ctx: Ctx2D, x: number, y: number, s: number, shapes: EyeShape[], color?: string): void;
export type PlanetKind =
  | "ring"
  | "bands"
  | "moon"
  | "ice"
  | "giant"
  | "twin"
  | "ocean"
  | "lava"
  | "desert"
  | "storm"
  | "crystal"
  | "double"
  | "swirl"
  | "spots"
  | "clouds"
  | "volcano"
  | "canyon"
  | "halo"
  | "comet"
  | "asteroid"
  | "pearl"
  | "nebula";
/** Every world an agent can be, the presets' six first. */
export const AGENT_WORLDS: PlanetKind[];
export const PLANET_KINDS: Record<AgentPresetColor, PlanetKind>;
export function planetKind(color?: AgentColorName | string | SkyPair, world?: string): PlanetKind;
export const PLANET_EYE: string;
export function eyeInk(color?: AgentColorName | string | SkyPair): string;
export const SATELLITE_COLORS: { idle: string; waiting: string; done: string; error: string };
export const SATELLITE_ORBIT: { rx: number; ry: number; tilt: number };
export function satelliteAt(angle: number): { x: number; y: number; behind: boolean };
export function drawAgent(ctx: Ctx2D, x: number, y: number, s: number, opts?: DrawAgentOptions): void;
export function spriteGrid(n?: number, style?: EyeStyle | string): string[];

export type AccessoryName =
  | "halo"
  | "dish"
  | "moon"
  | "sparkle"
  | "corona"
  | "beacon"
  | "armilla"
  | "aurora"
  | "comet"
  | "rocket"
  | "flag";
export const ACCESSORY_PALETTE: Record<string, string>;
/** One shape of an accessory, in the body's 16 units: a filled ellipse, a filled polygon or a round line. */
export type AccessoryShape =
  | { k: "e"; color: string; cx: number; cy: number; rx: number; ry: number; rot?: number; blink?: boolean }
  | { k: "p"; color: string; pts: [number, number][]; blink?: boolean }
  | { k: "l"; color: string; w: number; pts: [number, number][]; blink?: boolean };
export const ACCESSORIES: Record<AccessoryName, { top: number; shapes: AccessoryShape[] }>;
/** A shape's color now: the beacon's light blinks while the agent works. */
export function accessoryColor(shape: AccessoryShape, t?: number, active?: boolean): string;
/** Whether (x, y), in the body's 16 units, is inside one accessory shape. */
export function inAccessoryShape(shape: AccessoryShape, x: number, y: number): boolean;
/** An accessory's color at (x, y) in the body's 16 units, or undefined off it. */
export function accessoryAt(name: string, x: number, y: number, t?: number, active?: boolean): string | undefined;
export const ACCESSORY_NAMES: ["none", ...AccessoryName[]];
export const ACCESSORY_REACH: { top: number; left: number; right: number; bottom: number };
/** How far one accessory reaches above the body, in body fractions (0 for none): room for what sits over it. */
export function accessoryTop(name?: string): number;
export function drawAccessory(
  ctx: Ctx2D,
  s: number,
  name: string,
  frame?: BodyFrame,
  t?: number,
  active?: boolean,
): void;
/** Where each z of `drawSleep` starts (its top-left cell), on the body's 16×16 grid; each is 3 wide and 4 tall. */
export const SLEEP_SPOTS: [number, number][];
export function drawSleep(ctx: Ctx2D, s: number, frame: BodyFrame | undefined, color: string, t?: number): void;
export function sleepPose(t?: number, seed?: number): Pose;
