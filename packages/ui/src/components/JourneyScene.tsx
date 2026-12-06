import { type CSSProperties, useEffect, useRef, useState } from "react";
import { HOSTING_CAST } from "../sky/team";
import { Avatar } from "./Avatar";

/**
 * A move drawn as a crossing (ADR 0055, addendum 2026-11-16): the team leaves a barren red moon (where it was) for
 * a green world under a violet night (here). `wait`: at the start, in the sand. `go`: walking across, over and over while the scene shows.
 * `here`: arrived, happy. A soft painting on a small canvas, blended between the two night skies, each with its stars; the agents are the engine's
 * own, standing on the ground line. With reduced motion `go` rests on the far side. Decorative: the words under it
 * say the same. `at` (0 to 1, with `go`): how far along steps the person takes one at a time; the team walks there
 * from where it stood and waits (with reduced motion it is just there).
 */
export type Journey = "wait" | "go" | "here";

/** The land in cells; each cell is `CELL` CSS pixels tall, and as wide as the scene makes it. */
const W = 110;
const H = 37;
const CELL = 4;
/** The crossing, in seconds: a beat, the walk, a beat on the far side, then again. */
const LOOP = 9;
/** A step's walk with `at`, in seconds. */
const STEP_FOR = 1.4;
const WALK_FROM = 1;
const WALK_FOR = 4.6;
/**
 * Where the first agent starts and how far the team walks, in cells; the agents stand `GAP` apart. The team starts
 * past the laptop left in the sand, so no agent stands on it.
 */
const START = 10;
const GAP = 11;
const REACH = 46;

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
};
const smooth = (from: number, to: number, x: number) => {
  const k = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return k * k * (3 - 2 * k);
};
const TAU = Math.PI * 2;

const DESERT_SKY = ["#140812", "#2e1220", "#5c2132", "#9a3f42"];
const HOME_SKY = ["#060919", "#141c4a", "#363a8a", "#7a62c0"];
const SAND = ["#d07a55", "#984f33", "#7a3e28"];
const GRASS = ["#9be38a", "#46a352", "#337f40"];
const FLOWERS = ["#ffd1e8", "#fff3a0", "#ffffff"];

/** The ground line at a column (in cells): dunes on the left, a gentler hill on the right. */
const groundAt = (x: number) => {
  const g = smooth(38, 66, x);
  return (
    (27 + 2.2 * Math.sin(x * 0.16) + 1.2 * Math.sin(x * 0.41 + 1)) * (1 - g) +
    (25.5 + 1.8 * Math.sin(x * 0.11 + 2) + 0.8 * Math.sin(x * 0.29)) * g
  );
};

/** A vertical wash through `tones`, from y 0 to `to`. */
function wash(ctx: CanvasRenderingContext2D, tones: readonly string[], to: number) {
  const g = ctx.createLinearGradient(0, 0, 0, to);
  tones.forEach((c, i) => {
    g.addColorStop(i / (tones.length - 1), c);
  });
  return g;
}

function disc(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, c: string | CanvasGradient) {
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.ellipse(x, y, r, r, 0, 0, TAU);
  ctx.fill();
}

/**
 * The crossing, `w` × `h` CSS pixels, at time `t`: the red moon's sky blending into the home sky, stars, the red
 * giant, the ringed planet and its moon, the ground from sand to grass, what was left behind and what waits there.
 */
function drawLand(ctx: CanvasRenderingContext2D, w: number, h: number, t: number) {
  const cx = w / W;
  const X = (x: number) => x * cx;
  const Y = (y: number) => y * CELL;
  ctx.clearRect(0, 0, w, h);
  // The two skies: the home sky laid over the red one one pixel column at a time, more of it to the right.
  ctx.fillStyle = wash(ctx, DESERT_SKY, h * 0.78);
  ctx.fillRect(0, 0, w, h);
  const home = wash(ctx, HOME_SKY, h * 0.78);
  ctx.fillStyle = home;
  for (let px = 0; px < w; px++) {
    const a = smooth(38, 66, ((px + 0.5) / w) * W);
    if (a <= 0) continue;
    ctx.globalAlpha = a;
    ctx.fillRect(px, 0, 1, h);
  }
  ctx.globalAlpha = 1;
  // Stars over the upper part, each twinkling on its own beat.
  for (let y = 0; y < H * 0.62; y++)
    for (let x = 0; x < W; x++) {
      const k = hash(x, y);
      if (k >= 0.022) continue;
      ctx.globalAlpha = 0.5 + 0.5 * (0.5 + 0.5 * Math.sin(t * 2 + k * 900));
      disc(ctx, X(x + 0.5), Y(y + 0.5), k < 0.006 ? 1.4 : 0.9, "#e6ecff");
    }
  ctx.globalAlpha = 1;
  // The red giant: a glow, its corona breathing, the disc.
  const sx = X(14);
  const sy = Y(9);
  const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, Y(9));
  glow.addColorStop(0, "rgba(255,154,106,.55)");
  glow.addColorStop(1, "rgba(255,154,106,0)");
  disc(ctx, sx, sy, Y(9), glow);
  disc(ctx, sx, sy, Y(5.2 + 0.25 * Math.sin(t * 3)), "#ff9a6a");
  disc(ctx, sx, sy, Y(3.8), "#ffd2b0");
  // The ringed planet in the brand's amber, lit from the top left, and its small moon.
  const px = X(84);
  const py = Y(9);
  const pr = Y(3.6);
  const ring = (front: boolean) => {
    ctx.strokeStyle = "#c9d0da";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.ellipse(px, py, pr * 1.9, pr * 0.45, 0.22, front ? 0 : Math.PI, front ? Math.PI : TAU);
    ctx.stroke();
  };
  ring(false);
  disc(ctx, px, py, pr, "#f2c14e");
  disc(ctx, px - pr * 0.35, py - pr * 0.35, pr * 0.45, "#fbe6a6");
  ring(true);
  disc(ctx, X(101), Y(15), Y(1.4), "#cbc6bb");
  // The ground: one smooth line, sand turning to grass, deeper going down.
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let x = 0; x <= W; x += 0.5) ctx.lineTo(X(x), Y(groundAt(x)));
  ctx.lineTo(w, h);
  ctx.closePath();
  const land = ctx.createLinearGradient(0, 0, w, 0);
  land.addColorStop(0, SAND[1] as string);
  land.addColorStop(38 / W, SAND[1] as string);
  land.addColorStop(66 / W, GRASS[1] as string);
  land.addColorStop(1, GRASS[1] as string);
  ctx.fillStyle = land;
  ctx.fill();
  ctx.save();
  ctx.clip();
  const deep = ctx.createLinearGradient(0, Y(24), 0, h);
  deep.addColorStop(0, "rgba(0,0,0,0)");
  deep.addColorStop(1, "rgba(30,10,10,.35)");
  ctx.fillStyle = deep;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
  // Its lit edge.
  const edge = ctx.createLinearGradient(0, 0, w, 0);
  edge.addColorStop(38 / W, SAND[0] as string);
  edge.addColorStop(66 / W, GRASS[0] as string);
  ctx.strokeStyle = edge;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let x = 0; x <= W; x += 0.5) {
    if (x === 0) ctx.moveTo(X(x), Y(groundAt(x)) + 1);
    else ctx.lineTo(X(x), Y(groundAt(x)) + 1);
  }
  ctx.stroke();
  // Flowers on the green side.
  for (let x = 60; x < W; x++)
    if (hash(x, 3) < 0.18)
      disc(ctx, X(x + 0.5), Y(groundAt(x) + 1.6), 1.6, FLOWERS[Math.floor(hash(x, 7) * 3)] ?? "#fff");
  // A laptop half buried in the sand: what was left behind.
  const lx = X(2);
  const ly = Y(groundAt(4) + 1);
  ctx.save();
  ctx.translate(lx, ly);
  ctx.rotate(-0.18);
  ctx.fillStyle = "#5b5f6b";
  ctx.beginPath();
  ctx.roundRect(0, -Y(4.6), X(6), Y(4.2), 3);
  ctx.fill();
  ctx.fillStyle = "#2a2d36";
  ctx.beginPath();
  ctx.roundRect(2, -Y(4.6) + 2, X(6) - 4, Y(4.2) - 4, 2);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = "#7d8290";
  ctx.beginPath();
  ctx.roundRect(lx - 2, ly - 3, X(7.5), 4, 2);
  ctx.fill();
  // A cactus on the red moon.
  const cxp = X(44.5);
  const cg = Y(groundAt(44));
  ctx.strokeStyle = "#9fdcff";
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = X(1.6);
  ctx.beginPath();
  ctx.moveTo(cxp, cg);
  ctx.lineTo(cxp, cg - Y(6));
  ctx.moveTo(cxp, cg - Y(2.6));
  ctx.lineTo(cxp - X(2), cg - Y(2.6));
  ctx.lineTo(cxp - X(2), cg - Y(4.4));
  ctx.moveTo(cxp, cg - Y(2));
  ctx.lineTo(cxp + X(2.4), cg - Y(2));
  ctx.lineTo(cxp + X(2.4), cg - Y(3.6));
  ctx.stroke();
  // A beacon on the green world: a mast with a light that blinks.
  const bx = X(95.5);
  const bg = Y(groundAt(95));
  ctx.strokeStyle = "#9aa0ad";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(bx, bg);
  ctx.lineTo(bx, bg - Y(7));
  ctx.moveTo(bx - X(1.2), bg);
  ctx.lineTo(bx, bg - Y(3));
  ctx.lineTo(bx + X(1.2), bg);
  ctx.moveTo(bx - X(1), bg - Y(5));
  ctx.lineTo(bx + X(1), bg - Y(5));
  ctx.stroke();
  if (Math.sin(t * 4) > -0.2) {
    const halo = ctx.createRadialGradient(bx, bg - Y(7.6), 0, bx, bg - Y(7.6), 8);
    halo.addColorStop(0, "rgba(255,107,90,.6)");
    halo.addColorStop(1, "rgba(255,107,90,0)");
    disc(ctx, bx, bg - Y(7.6), 8, halo);
    disc(ctx, bx, bg - Y(7.6), 2.2, "#ff6b5a");
  }
  // Heat over the sand.
  for (let i = 0; i < 5; i++) {
    const a = Math.sin(t * 4 + i);
    if (a <= 0.4) continue;
    ctx.globalAlpha = a - 0.4;
    disc(ctx, X(18.5 + i * 4), Y(groundAt(18 + i * 4) - 3 - (i % 2)), 1.6, "#fde7b8");
  }
  ctx.globalAlpha = 1;
}

type Phase = "start" | "walking" | "arrived";

export function JourneyScene({ journey, at }: { journey: Journey; at?: number }) {
  const host = useRef<HTMLDivElement>(null);
  // Where the team stands now, so the next step's walk starts there.
  const stood = useRef(journey === "wait" ? 0 : 1);
  const target = journey === "go" && at !== undefined ? Math.max(0, Math.min(1, at)) : null;
  const canvas = useRef<HTMLCanvasElement>(null);
  const walkers = useRef<(HTMLSpanElement | null)[]>([]);
  // The agents' faces follow the walk: eyes closed in the sand, open on the way, happy on arrival.
  const [phase, setPhase] = useState<Phase>(journey === "wait" ? "start" : "arrived");
  const [hop, setHop] = useState(false);

  useEffect(() => {
    const el = host.current;
    const ctx = canvas.current?.getContext("2d");
    if (!el || !ctx) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const cv = canvas.current as HTMLCanvasElement;
    let raf = 0;
    let visible = true;
    let t0 = performance.now();
    let last: Phase | null = null;
    let hopping = false;
    const begun = t0;
    const from = stood.current;
    const frame = (now: number) => {
      let t = (now - t0) / 1000;
      if (t > LOOP) {
        t0 = now;
        t = 0;
      }
      // Drawn at the screen's density, at the scene's own size.
      const dpr = Math.max(1, Math.ceil(window.devicePixelRatio || 1));
      const cw = el.clientWidth;
      const ch = el.clientHeight || H * CELL;
      if (cv.width !== cw * dpr || cv.height !== ch * dpr) {
        cv.width = cw * dpr;
        cv.height = ch * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawLand(ctx, cw, ch, reduced ? 0 : t);
      let k = journey === "wait" ? 0 : 1;
      let walking = false;
      if (target !== null) {
        const w = reduced ? 1 : Math.min(1, (now - begun) / 1000 / STEP_FOR);
        k = from + (target - from) * w * w * (3 - 2 * w);
        walking = w < 1 && from !== target;
        stood.current = k;
      } else if (journey === "go" && !reduced) {
        const w = Math.max(0, Math.min(1, (t - WALK_FROM) / WALK_FOR));
        k = w * w * (3 - 2 * w);
        walking = k > 0 && k < 1;
      }
      const cell = el.clientWidth / W;
      walkers.current.forEach((w, i) => {
        if (!w) return;
        const x = START + i * GAP + k * REACH;
        const bob = walking ? -Math.abs(Math.sin(t * 9 + i)) * 4 : 0;
        const feet = groundAt(x + w.offsetWidth / cell / 2) * CELL;
        w.style.transform = `translate(${x * cell}px, ${feet - w.offsetHeight + 2 + bob}px)`;
      });
      // On the way through steps, the team is awake from the first one.
      const next: Phase = target !== null ? "walking" : k < 0.45 ? "start" : k < 1 ? "walking" : "arrived";
      if (next !== last) {
        last = next;
        setPhase(next);
      }
      const hops = target === null && journey === "go" && !reduced && k >= 1 && t < WALK_FROM + WALK_FOR + 2;
      if (hops !== hopping) {
        hopping = hops;
        setHop(hops);
      }
      if (visible && !reduced && journey !== "here") raf = requestAnimationFrame(frame);
    };
    const watch = new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? true;
      cancelAnimationFrame(raf);
      if (visible) raf = requestAnimationFrame(frame);
    });
    watch.observe(el);
    // The scene's width sets where the agents stand: drawn again when it changes.
    const sized = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(frame);
    });
    sized.observe(el);
    frame(t0);
    return () => {
      cancelAnimationFrame(raf);
      watch.disconnect();
      sized.disconnect();
    };
  }, [journey, target]);

  return (
    <div ref={host} className="ac-journey" data-journey={journey} aria-hidden="true">
      <canvas ref={canvas} className="ac-journey__land" />
      {HOSTING_CAST.map((a, i) => (
        <span
          key={a.name}
          ref={(el) => {
            walkers.current[i] = el;
          }}
          className="ac-journey__walker"
          data-hop={hop ? "" : undefined}
          style={{ "--i": i } as CSSProperties}
        >
          <Avatar
            kind="agent"
            name={a.name}
            appearance={a.look}
            size="lg"
            framed={false}
            state="idle"
            expression={phase === "arrived" ? "happy" : phase === "start" ? "closed" : undefined}
          />
        </span>
      ))}
    </div>
  );
}
