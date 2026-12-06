import { describe, expect, test } from "bun:test";
import type { BrainCtx } from "../src/brain/portrait";
import { setupDom } from "../testing/dom";

setupDom();

import { render } from "@testing-library/react";
import { BRAIN_KINDS, BRAIN_STATES, BrainIcon, BrainPortrait, bodyTones, drawBrain, OptionList } from "../src";
import { liveBrainCount } from "../src/brain/live";

/** Records what is drawn: the colors filled or stroked and the box every unclipped, untransformed shape covers. */
function fakeCtx() {
  const box = {
    x0: Number.POSITIVE_INFINITY,
    x1: Number.NEGATIVE_INFINITY,
    y0: Number.POSITIVE_INFINITY,
    y1: Number.NEGATIVE_INFINITY,
  };
  const seen = new Set<string>();
  const stack: [number, number][] = [];
  let [moved, clipped] = [0, 0];
  let shapes = 0;
  const add = (x: number, y: number) => {
    if (clipped || moved) return;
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
    save: () => stack.push([moved, clipped]),
    restore: () => {
      [moved, clipped] = stack.pop() ?? [0, 0];
    },
    translate: () => {
      moved++;
    },
    scale: () => {
      moved++;
    },
    rotate: () => {
      moved++;
    },
    beginPath: () => {},
    closePath: () => {},
    clip: () => {
      clipped++;
    },
    fill: () => {
      shapes++;
      seen.add(String(ctx.fillStyle));
    },
    stroke: () => {
      shapes++;
      seen.add(String(ctx.strokeStyle));
    },
    moveTo: add,
    lineTo: add,
    bezierCurveTo: (_a: number, _b: number, _c: number, _d: number, x: number, y: number) => add(x, y),
    quadraticCurveTo: (_a: number, _b: number, x: number, y: number) => add(x, y),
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
      seen.add(String(ctx.fillStyle));
      add(x, y);
      add(x + w, y + h);
    },
  };
  return { ctx: ctx as unknown as BrainCtx, box, seen, shapes: () => shapes };
}
const colors = (draw: (ctx: ReturnType<typeof fakeCtx>["ctx"]) => void) => {
  const { ctx, seen } = fakeCtx();
  draw(ctx);
  return seen;
};

describe("engine portraits", () => {
  test("every kind and state draws inside the 48×48 grid", () => {
    for (const kind of BRAIN_KINDS)
      for (const state of BRAIN_STATES) {
        const { ctx, box, shapes } = fakeCtx();
        drawBrain(ctx, kind, state, { t: 1.2 });
        expect(shapes()).toBeGreaterThan(10);
        expect(box.x0).toBeGreaterThanOrEqual(0);
        expect(box.y0).toBeGreaterThanOrEqual(0);
        expect(box.x1).toBeLessThanOrEqual(48);
        expect(box.y1).toBeLessThanOrEqual(48);
      }
  });

  test("the small agent wears the agent's own color and accessory; the default is sky", () => {
    const rose = bodyTones("rose");
    const sky = bodyTones("sky");
    const own = colors((ctx) =>
      drawBrain(ctx, "claude_code", "idle", { agentLook: { color: "rose", accessory: "corona" } }),
    );
    expect(rose.some((c) => own.has(c))).toBe(true);
    expect(own.has("#f2c14e")).toBe(true); // the corona's gold
    const plain = colors((ctx) => drawBrain(ctx, "codex", "idle"));
    expect(sky.some((c) => plain.has(c))).toBe(true);
    expect(rose.some((c) => plain.has(c))).toBe(false);
  });

  test("Codex's screen shows the code when on and goes dark when off; the agent's bubble only while awake", () => {
    expect(colors((ctx) => drawBrain(ctx, "codex", "idle")).has("#6fd6bf")).toBe(true);
    expect(colors((ctx) => drawBrain(ctx, "codex", "off")).has("#6fd6bf")).toBe(false);
    expect(colors((ctx) => drawBrain(ctx, "agent", "idle")).has("#c4c4be")).toBe(true);
    expect(colors((ctx) => drawBrain(ctx, "agent", "off")).has("#c4c4be")).toBe(false);
  });

  test("the portrait is the 48-unit grid at the screen's density; decorative unless labeled; off is gray", () => {
    const { container, unmount } = render(
      <div>
        <BrainPortrait kind="claude_code" />
        <BrainPortrait kind="codex" state="off" size={96} label="Codex" agent={{ color: "teal" }} />
        <BrainIcon kind="agent" state="working" />
      </div>,
    );
    const [small, big] = [...container.querySelectorAll("canvas.ac-brain")] as HTMLCanvasElement[];
    expect(small?.width).toBe(48);
    expect(small?.style.width).toBe("48px");
    expect(small?.getAttribute("aria-hidden")).toBe("true");
    expect(small?.dataset.kind).toBe("claude_code");
    expect(small?.dataset.state).toBe("idle");
    expect(big?.style.width).toBe("96px");
    expect(big?.classList.contains("ac-brain--off")).toBe(true);
    expect(big?.getAttribute("aria-label")).toBe("Codex");
    const icon = container.querySelector("svg.ac-icon.ac-brain-icon");
    expect(icon?.classList.contains("ac-brain-icon--working")).toBe(true);
    expect(icon?.querySelectorAll(".ac-brain-eye")).toHaveLength(2);
    expect(liveBrainCount()).toBe(2);
    unmount();
    expect(liveBrainCount()).toBe(0);
  });

  test("option cards: illustration on top, a foot, and the chosen one's settings under all the cards", () => {
    const { container } = render(
      <OptionList
        aria-label="Motor"
        layout="cards"
        value="agent"
        onValueChange={() => {}}
        options={[
          { value: "agent", title: "Agente", leading: <BrainPortrait kind="agent" />, foot: "Pela API", children: "x" },
          { value: "codex", title: "Codex", leading: <BrainPortrait kind="codex" />, foot: "MacBook" },
        ]}
      />,
    );
    const grid = container.querySelector(".ac-optlist--cards .ac-optlist__cards") as HTMLElement;
    expect(grid.querySelectorAll('[role="radio"]')).toHaveLength(2);
    expect([...grid.querySelectorAll(".ac-optrow__foot")].map((f) => f.textContent)).toEqual(["Pela API", "MacBook"]);
    expect(grid.querySelector(".ac-optrow__more")).toBeNull();
    expect(container.querySelector(".ac-optrow__more--cards")?.textContent).toBe("x");
  });
});
