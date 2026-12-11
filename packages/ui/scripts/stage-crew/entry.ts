// The browser half of render.mjs: the real painted Orbis (painted.ts), drawn on a canvas as the apps draw them.
import { drawPainted, paintedSprites } from "../../src/agent/painted";

declare global {
  interface Window {
    drawCrew: (name: string, pose: object, size: number) => Promise<string>;
  }
}

window.drawCrew = async (name, pose, size) => {
  const until = performance.now() + 8000;
  // The sprites load on first ask: ask until they are in.
  while (!paintedSprites(name as never, "l") && performance.now() < until) await new Promise((r) => setTimeout(r, 50));
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx || !drawPainted(ctx, 0, 0, size, { orbi: name, navigator: name === "kepler", pose, size: "l" }))
    throw new Error(`${name} did not draw`);
  return canvas.toDataURL("image/webp", 0.86);
};
