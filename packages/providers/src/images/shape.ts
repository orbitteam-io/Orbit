import type { ImageAspect, ImageModelInfo, ImageSize } from "./models";

/** Width over height. */
export function aspectRatio(aspect: ImageAspect): number {
  const [width, height] = aspect.split(":").map(Number);
  return (width ?? 1) / (height ?? 1);
}

/** The aspect the model takes nearest to the one asked (the same one when it takes it), compared on a log scale. */
export function nearestAspect(info: Pick<ImageModelInfo, "aspects">, aspect: ImageAspect): ImageAspect {
  if (info.aspects.includes(aspect)) return aspect;
  const target = Math.log(aspectRatio(aspect));
  const gap = (candidate: ImageAspect) => Math.abs(Math.log(aspectRatio(candidate)) - target);
  let best: ImageAspect = info.aspects[0] ?? "1:1";
  for (const candidate of info.aspects) if (gap(candidate) < gap(best)) best = candidate;
  return best;
}

/** GPT Image's first models take only these three, chosen by how wide the asked shape is. */
function fixedSize(ratio: number): string {
  if (ratio > 1.15) return "1536x1024";
  if (ratio < 0.87) return "1024x1536";
  return "1024x1024";
}

/** To the nearest multiple of 16, at least 16. */
const onGrid = (pixels: number) => Math.max(16, Math.round(pixels / 16) * 16);

/**
 * The pixels to ask for, as `WIDTHxHEIGHT` in multiples of 16. At 1K a square is 1024 and other shapes 1536 on the
 * long side (GPT Image's own sizes); at 2K the long side is 2048. `fixedThree` is for a model that takes only GPT
 * Image's three sizes: it gets the nearest.
 */
export function imagePixels(aspect: ImageAspect, size: ImageSize = "1K", fixedThree = false): string {
  const ratio = aspectRatio(aspect);
  if (fixedThree) return fixedSize(ratio);
  let longSide = 1536;
  if (size === "2K") longSide = 2048;
  else if (ratio === 1) longSide = 1024;
  const landscape = ratio >= 1;
  const width = landscape ? longSide : onGrid(longSide * ratio);
  const height = landscape ? onGrid(longSide / ratio) : longSide;
  return `${width}x${height}`;
}
