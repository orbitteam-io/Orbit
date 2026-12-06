import { describe, expect, test } from "bun:test";
import type { ComputerCtx } from "../src/computer/portrait";
import { setupDom } from "../testing/dom";

setupDom();

import { render } from "@testing-library/react";
import { COMPUTER_KINDS, COMPUTER_STATES, ComputerIcon, ComputerPortrait, drawComputer } from "../src";
import { liveComputerCount } from "../src/computer/live";
import { COMPUTER_ART, COMPUTER_ROWS, PHONE_KINDS } from "../src/computer/portrait.js";

/** Records what is drawn: the colors filled and the box every visible shape covers (clipped shapes only add color). */
function fakeCtx() {
  const box = {
    x0: Number.POSITIVE_INFINITY,
    x1: Number.NEGATIVE_INFINITY,
    y0: Number.POSITIVE_INFINITY,
    y1: Number.NEGATIVE_INFINITY,
  };
  const colors = new Set<string>();
  const stack: [number, number, number][] = [];
  let [ox, oy, clipped] = [0, 0, 0];
  let shapes = 0;
  const add = (x: number, y: number) => {
    if (clipped || ox || oy) return;
    box.x0 = Math.min(box.x0, x);
    box.x1 = Math.max(box.x1, x);
    box.y0 = Math.min(box.y0, y);
    box.y1 = Math.max(box.y1, y);
  };
  const ctx = {
    fillStyle: "" as unknown,
    strokeStyle: "" as unknown,
    lineWidth: 1,
    lineCap: "butt" as CanvasLineCap,
    lineJoin: "miter" as CanvasLineJoin,
    save: () => stack.push([ox, oy, clipped]),
    restore: () => {
      [ox, oy, clipped] = stack.pop() ?? [0, 0, 0];
    },
    translate: (x: number, y: number) => {
      ox += x;
      oy += y;
    },
    rotate: () => {},
    beginPath: () => {},
    closePath: () => {},
    clip: () => {
      clipped++;
    },
    fill: () => {
      shapes++;
      colors.add(String(ctx.fillStyle));
    },
    stroke: () => {
      shapes++;
    },
    moveTo: add,
    lineTo: add,
    roundRect: (x: number, y: number, w: number, h: number) => {
      add(x, y);
      add(x + w, y + h);
    },
    ellipse: (x: number, y: number, rx: number, ry: number) => {
      add(x - rx, y - ry);
      add(x + rx, y + ry);
    },
    fillRect: (x: number, y: number, w: number, h: number) => {
      shapes++;
      colors.add(String(ctx.fillStyle));
      add(x, y);
      add(x + w, y + h);
    },
  };
  return { ctx: ctx as unknown as ComputerCtx, box, colors, shapes: () => shapes };
}

describe("computer portraits", () => {
  test("every kind and state draws inside the 48×48 grid", () => {
    for (const kind of COMPUTER_KINDS)
      for (const state of COMPUTER_STATES) {
        const { ctx, box, shapes } = fakeCtx();
        drawComputer(ctx, kind, state, { t: 1.2 });
        expect(shapes()).toBeGreaterThan(15);
        expect(box.x0).toBeGreaterThanOrEqual(0);
        expect(box.y0).toBeGreaterThanOrEqual(0);
        expect(box.x1).toBeLessThanOrEqual(48);
        expect(box.y1).toBeLessThanOrEqual(48);
      }
  });

  test("the screen shows space when on and goes dark when offline", () => {
    const sky = (state: "online" | "offline") => {
      const { ctx, colors } = fakeCtx();
      drawComputer(ctx, "mac", state);
      // Space's bands blend its deep blues: a tone with far more blue than red.
      return [...colors].some((c) => {
        const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(c);
        return m ? Number.parseInt(m[3] as string, 16) - Number.parseInt(m[1] as string, 16) > 40 : false;
      });
    };
    expect(sky("online")).toBe(true);
    expect(sky("offline")).toBe(false);
  });

  test("each kind draws only inside its art's columns and rows, in every state and frame, its shadow included", () => {
    for (const kind of [...COMPUTER_KINDS, ...PHONE_KINDS]) {
      const [first, count] = COMPUTER_ART[kind];
      const [top, rows] = COMPUTER_ROWS[kind];
      const { ctx, box } = fakeCtx();
      for (const state of COMPUTER_STATES)
        for (const dark of [false, true]) for (let t = 0; t < 8; t += 0.5) drawComputer(ctx, kind, state, { dark, t });
      // Both edges are reached: the box is no wider or taller than the art.
      expect(box.x0).toBeGreaterThanOrEqual(first);
      expect(box.x0).toBeLessThan(first + 1);
      expect(box.x1).toBeLessThanOrEqual(first + count);
      expect(box.x1).toBeGreaterThanOrEqual(first + count - 1);
      expect(box.y0).toBeGreaterThanOrEqual(top);
      expect(box.y0).toBeLessThan(top + 1);
      expect(box.y1).toBeLessThanOrEqual(top + rows);
      expect(box.y1).toBeGreaterThanOrEqual(top + rows - 1);
    }
    const { container, unmount } = render(<ComputerPortrait kind="mac" state="online" size={96} />);
    // The Mac starts 6 units down and ends 9 units over the bottom (48 − 6 − 33): 12px and 18px at twice the grid.
    const box = container.querySelector("canvas") as HTMLElement;
    expect(box.style.getPropertyValue("--art-top")).toBe("12px");
    expect(box.style.getPropertyValue("--art-bottom")).toBe("18px");
    unmount();
  });

  test("the portrait is its art's columns by the 48-unit grid, at the screen's density; decorative unless labeled", () => {
    const { container, unmount } = render(
      <div>
        <ComputerPortrait kind="mac" state="online" />
        <ComputerPortrait kind="windows" state="paused" size={96} label="Computador do escritório" />
        <ComputerPortrait kind="linux" state="online" size={96} />
        <ComputerIcon kind="windows" />
      </div>,
    );
    const [small, big, tower] = [...container.querySelectorAll("canvas.ac-computer")] as HTMLCanvasElement[];
    // The backing store holds the drawing at the density shown (one unit a pixel at 48 on a plain screen).
    expect(small?.width).toBe(42);
    expect(small?.height).toBe(48);
    expect(big?.width).toBe(80);
    expect(small?.style.width).toBe("42px");
    expect(small?.style.height).toBe("48px");
    expect(small?.getAttribute("aria-hidden")).toBe("true");
    expect(small?.dataset.kind).toBe("mac");
    expect(big?.style.width).toBe("80px");
    expect(big?.style.height).toBe("96px");
    // The tower is narrow: its box no longer leaves half the grid empty around it.
    expect(tower?.width).toBe(50);
    expect(tower?.style.width).toBe("50px");
    expect(big?.dataset.state).toBe("paused");
    expect(big?.getAttribute("aria-label")).toBe("Computador do escritório");
    expect(container.querySelector("svg.ac-icon")).not.toBeNull();
    expect(liveComputerCount()).toBe(3);
    unmount();
    expect(liveComputerCount()).toBe(0);
  });
});
