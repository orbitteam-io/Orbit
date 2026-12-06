import type { Ctx2D } from "../agent/engine.js";

export type StarField = "light" | "shine" | "eyes" | "mouth" | "cheeks" | "extra" | "bg";
export type StarRecipe = Record<StarField, string>;

export const STAR_LIGHTS: Record<string, [string, string, string]>;
export const STAR_FIELDS: Record<StarField, string[]>;
export const STAR_DEFAULT: StarRecipe;
export const STAR_BOX: { cx: number; cy: number; r: number };
export const STAR_MARK: "#px=";
export function cleanStar(recipe: Partial<StarRecipe> | null | undefined): StarRecipe;
export function isStar(recipe: unknown): recipe is StarRecipe;
/** "2." and the values in `STAR_FIELDS` order. */
export function encodeStar(recipe: Partial<StarRecipe>): string;
/** "2." as is, a first portrait's "1." as its own star; null for anything else. */
export function decodeStar(code: unknown): StarRecipe | null;
export function starOfPerson(person: Record<string, string>): StarRecipe;
export function randomStar(seed?: number): StarRecipe;
export function starSwatchOf(field: StarField, value: string): string | null;
export function starOfUrl(url: string | null | undefined): StarRecipe | null;
export function starCropFor(px: number): "face" | "full";
/** Paints the star in a `size` square at (x, y); `sky: false` leaves its night out. Solid fills only. */
export function paintStar(
  ctx: Ctx2D,
  recipe: Partial<StarRecipe>,
  x?: number,
  y?: number,
  size?: number,
  options?: { sky?: boolean },
): void;
export function renderStar(
  canvas: HTMLCanvasElement,
  recipe: Partial<StarRecipe>,
  options?: { crop?: "face" | "full"; px?: number },
): boolean;
