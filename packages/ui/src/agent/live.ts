/**
 * Living agents: one shared loop draws every agent avatar on screen from the
 * agent engine (engine.js). Every agent on screen is alive while someone looks:
 * one at work, waiting on someone, making a face, under the pointer or following
 * the gaze about 24 times a second, one at rest or asleep about 12 (its breath,
 * glances and blinks read the same; at most REST_BUDGET of them a frame, so a
 * page with a crowd stays light). Its face follows the moment the way a person's
 * does (`contextPose`): a new request startles it a little, then it gets
 * curious, ponders, and settles into a focused look when the work runs long; a
 * finished task makes it glad; the pointer coming over it gets a smile. With
 * nobody looking (`sight`, ADR 0228) none moves, after a while with no input
 * only one at work does, with reduced motion none does, and with nothing moving
 * the loop stops. A page can set a gaze point (the landing's pointer): avatars
 * inside an element marked `data-gaze` turn their heads toward it.
 */
import { onSight, type Sight, sight } from "../sight";
import { avatarSky } from "../sky/avatar";
import { PAINT_ATTRS } from "../theme";
import { AURA_MIN_SIZE, bobOf, DONE_SECONDS, doneHop, drawDone, drawHalo, drawTwinkle, spinOf, trailOf } from "./aura";
import {
  ACCESSORY_REACH,
  bodyTones,
  type DrawAgentOptions,
  drawAccessory,
  drawAgent,
  drawSleep,
  EYE_COLOR,
  idlePose,
  type Pose,
  SATELLITE_COLORS,
  sleepPose,
} from "./engine.js";
import { drawOrbitBody } from "./orbit-body";
import {
  drawOrbi,
  drawPainted,
  type OrbiWay,
  onPaintedReady,
  orbiWayOf,
  paintedPending,
  paintedReady,
  paintedTile,
  restPose,
} from "./painted";

export interface LiveAgent {
  canvas: HTMLCanvasElement;
  /** The avatar's box (the body), for size and gaze. */
  box: HTMLElement;
  /** Read each frame: what to draw. */
  look: () => {
    color?: DrawAgentOptions["color"];
    eyes?: DrawAgentOptions["eyes"];
    accessory?: string;
    /** Its world (see AGENT_WORLDS); without it, its color's. */
    world?: string;
    /** The painted Orbi it wears (ADR 0280 addendum of 2026-12-08). */
    portrait?: number;
    orbi?: string;
    name?: string;
    orbitName?: string;
    state: "idle" | "thinking" | "writing" | "waiting" | "sleeping";
    expression?: Pose["expression"];
    seed: number;
    /** Plays the transient face started by `playAgentReaction` with this key (e.g. a message id). */
    reactionKey?: string;
    /** The agent's own key (`agentMoodKey`): plays its moments, `playAgentMood`, on this face too. */
    moodKey?: string;
    /** Stands in its tile: its own pixel sky fills the box and the agent stands inside it. */
    framed?: boolean;
    /** Kepler, the right hand: its own painting, which no other agent wears. */
    navigator?: boolean;
  };
}

/** What a painting reads of a live look: everything that makes the agent its own. */
function paintedLook(look: ReturnType<LiveAgent["look"]>) {
  return {
    color: typeof look.color === "string" ? look.color : undefined,
    name: look.name,
    world: look.world,
    portrait: look.portrait,
    orbi: look.orbi,
    eyes: typeof look.eyes === "string" ? look.eyes : undefined,
    accessory: look.accessory,
    navigator: look.navigator,
  };
}

/**
 * A person's 👍 (`up`) or 👎 (`down`) on what this agent wrote, and the moments of its own work it shows on its face
 * (ADR 0280 addendum of 2026-12-07): `approved` when a person approves what it asked, `done` when a task ends,
 * `failed` when one fails.
 */
export type AgentReaction = "up" | "down" | "approved" | "done" | "failed";
/** How long the face lasts before the agent goes back to idle. */
export const REACTION_SECONDS = 1.6;
/** Each reaction's length (seconds): a task's end is a longer moment than a thumb. */
export const REACTION_LENGTH: Record<AgentReaction, number> = {
  up: REACTION_SECONDS,
  down: REACTION_SECONDS,
  approved: REACTION_SECONDS,
  done: 2.4,
  failed: 2.2,
};
/** When each reaction's face changes (seconds in), for a page that stands still and draws only at the changes. */
const FACE_CHANGES: Record<AgentReaction, number[]> = {
  up: [0.65],
  down: [0.55, 0.95],
  approved: [0.65],
  done: [0.9, 1.7],
  failed: [0.45, 1.6],
};
const reactions = new Map<string, { kind: AgentReaction; t0: number }>();
const clock = () => (typeof performance === "object" ? performance.now() : Date.now());

/** The key every face of one agent answers to, whatever message or list it stands in (`moodKey` on an avatar). */
export const agentMoodKey = (agentId: string) => `agent:${agentId}`;

/** Every face of this agent on the page makes the moment's face (see `AgentReaction`). */
export function playAgentMood(agentId: string, kind: AgentReaction) {
  playAgentReaction(agentMoodKey(agentId), kind);
}

/**
 * The face for a reaction `e` seconds in: 👍 (and an approval) is
 * happy, then hearts, with a small hop at the start; 👎 is surprised, then sad
 * for a moment, then a thoughtful look up and aside. A task done is a celebration: three hops, happy, then hearts,
 * then a satisfied look. A task failed is a moment of surprise, then sad eyes looking down, then it looks up again.
 * With reduced motion only the expression changes (no hop, no turn). `hop` is a fraction of the body's size.
 */
export function reactionPose(kind: AgentReaction, e: number, still: boolean): { pose: Pose; hop: number } {
  if (kind === "done") {
    const expression = e < 0.9 ? "happy" : e < 1.7 ? "heart" : "happy";
    if (still) return { pose: { expression, blink: false, turn: [0, 0], squash: 0 }, hop: 0 };
    // Three hops, each lower than the one before, and the head tipped up while it jumps.
    const hopping = e < 1.2;
    return {
      pose: {
        expression,
        blink: false,
        turn: hopping ? [Math.sin(e * 6) * 0.25, -0.25] : [0, -0.1],
        squash: hopping ? Math.sin(e * 15.7) * 0.9 * (1 - e / 1.2) : 0,
      },
      hop: hopping ? Math.abs(Math.sin((e * Math.PI) / 0.4)) * 0.1 * (1 - e / 1.5) : 0,
    };
  }
  if (kind === "failed") {
    if (e < 0.45)
      return {
        pose: { expression: "surprised", blink: false, turn: still ? [0, 0] : [0, -0.1], squash: still ? 0 : -0.5 },
        hop: 0,
      };
    if (e < 1.6)
      return {
        pose: { expression: "sad", blink: false, look: [0, 0.12], turn: still ? [0, 0] : [0, 0.3], squash: 0 },
        hop: 0,
      };
    return {
      pose: { expression: undefined, blink: false, look: [0, -0.1], turn: still ? [0, 0] : [0, -0.15], squash: 0 },
      hop: 0,
    };
  }
  if (kind === "up" || kind === "approved") {
    const expression = e < 0.65 ? "happy" : "heart";
    if (still) return { pose: { expression, blink: false, turn: [0, 0], squash: 0 }, hop: 0 };
    return {
      pose: {
        expression,
        blink: false,
        turn: [0, -0.2],
        squash: Math.sin(e * 13) * 0.8 * Math.max(0, 1 - e / 1.2),
      },
      hop: e < 0.6 ? Math.abs(Math.sin((e * Math.PI) / 0.3)) * 0.07 : 0,
    };
  }
  if (e < 0.55)
    return {
      pose: { expression: "surprised", blink: false, turn: still ? [0, 0] : [0, -0.1], squash: still ? 0 : -0.6 },
      hop: 0,
    };
  // A moment of sad eyes, looking down, before it thinks it over.
  if (e < 0.95)
    return {
      pose: { expression: "sad", blink: false, look: [0, 0.08], turn: still ? [0, 0] : [0, 0.25], squash: 0 },
      hop: 0,
    };
  return {
    pose: { expression: undefined, blink: false, look: [-0.28, -0.32], turn: still ? [0, 0] : [-0.4, -0.3], squash: 0 },
    hop: 0,
  };
}

/** The reaction playing for `key` and how far in it is (seconds), or null. */
export function agentReactionOf(key: string | undefined): { kind: AgentReaction; elapsed: number } | null {
  if (!key) return null;
  const r = reactions.get(key);
  if (!r) return null;
  const elapsed = (clock() - r.t0) / 1000;
  if (elapsed > REACTION_LENGTH[r.kind]) {
    reactions.delete(key);
    return null;
  }
  return { kind: r.kind, elapsed };
}

/**
 * Every avatar drawn with `reactionKey === key` makes the reaction's face for
 * ~1.6 s, then goes back to idle. With reduced motion the loop stands still,
 * so the faces are drawn at each change.
 */
export function playAgentReaction(key: string, kind: AgentReaction) {
  reactions.set(key, { kind, t0: clock() });
  const redraw = () => {
    for (const a of agents) {
      const look = a.look();
      if (look.reactionKey === key || look.moodKey === key) drawLive(a, clock() / 1000);
    }
  };
  redraw();
  if (reduced()) {
    for (const at of [...FACE_CHANGES[kind], REACTION_LENGTH[kind] + 0.05]) setTimeout(redraw, at * 1000 + 50);
  } else wakeLiveAgents();
}

const agents = new Set<LiveAgent>();
const visible = new WeakSet<HTMLElement>();
/** Boxes under the pointer: their agent moves, whatever it is doing. */
const hovered = new WeakSet<HTMLElement>();
/** Moving on the last frame drawn: one that stops gets its still frame, once. */
const moving = new Set<LiveAgent>();
let raf = 0;
/** An agent on screen moved on the last frame drawn: the loop asks for the next one. */
let wanted = false;
let last = 0;
let lastRest = 0;
let gaze: { x: number; y: number } | null = null;
let observer: IntersectionObserver | null = null;
/** Frame gaps (ms): an agent at work, and one at rest. */
const ACTIVE_MS = 40;
const REST_MS = 80;
/** At most this many agents at rest are drawn in one rest frame; the others hold their last frame until the next. */
export const REST_BUDGET = 24;
/** Where the rest frames start in the list, so that past the budget every agent takes its turn. */
let restFrom = 0;

// Read every frame for every avatar: kept here instead of asking the page (a layout read, a media query).
const sizes = new WeakMap<HTMLElement, number>();
let resizes: ResizeObserver | null = null;
let darkCache = new WeakMap<Element, boolean>();
let motionQuery: MediaQueryList | null | undefined;
const reduced = () => {
  if (motionQuery === undefined) {
    motionQuery = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    // Motion allowed again: the loop starts moving.
    motionQuery?.addEventListener?.("change", () => {
      if (!motionQuery?.matches) wakeLiveAgents();
    });
  }
  return motionQuery?.matches === true;
};

// From the ResizeObserver, which reads it while the layout is fresh. Read here, right after another avatar's canvas
// changed size, it would lay the whole page out again for each avatar: a conversation opens with a hundred of them.
const sizeOf = (box: HTMLElement) => sizes.get(box) ?? (typeof ResizeObserver === "function" ? 0 : box.clientWidth);

/** How many agents the loop is drawing (tests). */
export function liveAgentCount() {
  return agents.size;
}

/** The current gaze point (client coordinates), if a page set one. */
export function getGaze() {
  return gaze;
}

/** Where avatars inside `[data-gaze]` look (client coordinates), or null to let them wander. */
export function setGaze(point: { x: number; y: number } | null) {
  gaze = point;
  if (point) wakeLiveAgents();
}

/** The mild faces an agent at rest makes now and then on its own. */
const IDLE_FACES: NonNullable<Pose["expression"]>[] = ["happy", "wink", "curious", "closed"];

/** What the agent was doing, what it does now and since when (seconds on `clock`): the moment its face follows. */
type Moment = {
  state: ReturnType<LiveAgent["look"]>["state"];
  from?: ReturnType<LiveAgent["look"]>["state"];
  at: number;
};

/**
 * The face for the moment, from the state and how long it has lasted (`e`, seconds), like a person's: a new request
 * (rest to thinking) is a small start, eyes wide and a stretch up, then a curious look; thinking ponders, glancing up
 * and aside; past 8 s (hard work) the eyes narrow in focus, with a glance up now and then; the first words
 * after thinking come with a glad face; waiting on someone it looks up hopefully and wonders now and then; at rest it
 * glances round, blinks and breathes with a mild face now and then. `still`: the one pose held without motion.
 */
export function contextPose(m: Moment, e: number, t: number, seed: number, still: boolean, way?: OrbiWay): Pose {
  const state = m.state;
  if (state === "sleeping") return sleepPose(still ? undefined : t, seed);
  if (still) {
    if (state === "writing") return { writing: true, turn: [0, 0.1] };
    if (state === "waiting") return { turn: [0.05, -0.32], look: [0, -0.12] };
    return { turn: [0, 0], blink: false, squash: 0 };
  }
  const fresh = m.from === "idle" || m.from === "sleeping" || m.from === "waiting" || m.from === undefined;
  if (state === "writing") {
    if (m.from === "thinking" && e < 0.7)
      return { expression: "happy", turn: [0, -0.15], squash: Math.sin(e * 11) * 0.5 * (1 - e / 0.7) };
    // A typing rhythm: small nods and the head moving along the line.
    return {
      writing: true,
      turn: [Math.sin(t * 1.3 + seed) * 0.15, 0.1 + Math.abs(Math.sin(t * 4.5 + seed)) * 0.05],
      squash: Math.sin(t * 9 + seed) * 0.18,
    };
  }
  if (state === "thinking") {
    if (fresh && e < 0.5) return { expression: "surprised", turn: [0, -0.15], squash: -0.6 * (1 - e / 0.5) };
    if (fresh && e < 1.5) return { expression: "curious", turn: [0.3, -0.2], look: [0.04, -0.06] };
    const pose: Pose = idlePose(t, seed, { active: true, expressions: [] });
    if (e > 8) {
      // Hard work: focused, looking a little down at it, a glance up for a breath every 6 s.
      const beat = (t + seed * 3) % 6;
      if (beat < 0.9)
        return { ...pose, expression: undefined, turn: [Math.sin(t + seed) * 0.4, -0.3], look: [0, -0.1] };
      return { ...pose, expression: "focus", turn: [pose.turn?.[0] ? pose.turn[0] * 0.35 : 0, 0.12], blink: false };
    }
    // Pondering: up and aside, slowly from one side to the other.
    const g = Math.sin(t * 0.6 + seed);
    return { ...pose, expression: undefined, turn: [g * 0.45, -0.3], look: [g * 0.1, -0.13] };
  }
  if (state === "waiting") {
    const pose: Pose = idlePose(t, seed, { every: 99, expressions: [] });
    const g = Math.sin(t * 0.35 + seed * 2);
    pose.turn = [g > 0.85 ? 0.45 : g < -0.9 ? -0.4 : 0.05, -0.32];
    pose.look = [0, -0.12];
    // Now and then it wonders whether you'll answer.
    if ((t + seed * 4) % 7 < 1.2) pose.expression = "curious";
    return pose;
  }
  return restPose(t, seed, way ?? { faces: IDLE_FACES, every: 14 });
}

/** Each agent's moment, kept across frames. */
const moments = new WeakMap<LiveAgent, Moment>();
/** When the pointer came over each box (seconds on `clock`): a smile to greet it. */
const hoveredAt = new WeakMap<HTMLElement, number>();

function momentOf(agent: LiveAgent, state: Moment["state"]): Moment {
  const was = moments.get(agent);
  if (was?.state === state) return was;
  const now: Moment = { state, from: was?.state, at: was ? clock() / 1000 : -1e9 };
  moments.set(agent, now);
  return now;
}

/** The pose for an agent now: its moment's face, a greeting under the pointer, a glad face as work ends, the gaze. */
function poseFor(agent: LiveAgent, t: number, gazing: boolean, still: boolean): Pose {
  const a = agent.look();
  const m = momentOf(agent, a.state);
  const now = clock() / 1000;
  const pose = contextPose(m, now - m.at, t, a.seed, still, orbiWayOf(paintedLook(a)));
  if (a.expression) pose.expression = a.expression;
  if (still || a.state !== "idle") return pose;
  // Just finished: glad for a moment while the sparks fly.
  if ((m.from === "thinking" || m.from === "writing") && now - m.at < 1.6) {
    pose.expression = "happy";
    pose.squash = Math.sin((now - m.at) * 10) * 0.5 * (1 - (now - m.at) / 1.6);
  }
  // The pointer came over it: a smile, looking at you.
  const over = hoveredAt.get(agent.box);
  if (over !== undefined && hovered.has(agent.box) && now - over < 1.1) {
    pose.expression = "happy";
    pose.turn = [0, -0.1];
  }
  if (gazing && gaze) {
    const r = agent.box.getBoundingClientRect();
    const k = (v: number) => Math.max(-1, Math.min(1, v));
    pose.turn = [k((gaze.x - (r.left + r.width / 2)) / 380), k((gaze.y - (r.top + r.height / 2)) / 300)];
  }
  return pose;
}

const isDark = (el: Element) => {
  let dark = darkCache.get(el);
  if (dark === undefined) {
    dark = el.closest("[data-theme]")?.getAttribute("data-theme") === "dark";
    darkCache.set(el, dark);
  }
  return dark;
};

/**
 * Draws one agent now: at `t` if it moves (`agentMotion`), else in its still pose. Framed: the canvas is the tile (the
 * agent's sky, then the agent standing in it). Unframed: the canvas is a bit larger than the box, with room for
 * accessories.
 */
export function drawLive(agent: LiveAgent, t: number) {
  const { canvas, box } = agent;
  const size = sizeOf(box);
  if (!size) return;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext("2d");
  } catch {
    return;
  }
  if (!ctx) return;
  const still = motionOf(agent) === "still";
  const dpr = Math.min(2, typeof devicePixelRatio === "number" ? devicePixelRatio : 1);
  if (agent.look().framed) {
    drawFramed(agent, ctx, size, dpr, t, still);
    return;
  }
  const R = ACCESSORY_REACH;
  const w = Math.round(size * (1 + R.left + R.right) * dpr);
  const h = Math.round(size * (1 + R.top + R.bottom) * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.clearRect(0, 0, w, h);
  const look = agent.look();
  const s = size * dpr;
  const { pose, hop: lift } = livePose(agent, t, still);
  // Finished work: a lift and a fan of sparks for a moment (ended `e` seconds ago; still frames skip it).
  const e = still ? -1 : sinceDone(agent, look.state);
  const bob = still ? 0 : bobOf(t, look.seed);
  const hop = (lift + doneHop(e) - bob) * s;
  const x = R.left * s;
  const y = R.top * s - hop;
  if (
    !look.portrait &&
    look.orbitName !== undefined &&
    look.orbi?.startsWith("orb-") &&
    drawOrbitBody(
      ctx,
      x,
      y,
      s,
      {
        ...paintedLook(look),
        key: look.moodKey,
        name: look.orbitName,
        pose,
        sleeping: look.state === "sleeping",
        working: look.state === "thinking" || look.state === "writing",
      },
      still ? 0 : t,
    )
  )
    return;
  const aura = size >= AURA_MIN_SIZE;
  // A painted Orbi is the painting alone (ADR 0280): the drawn planet's halo, satellite, accessory, zz, twinkles and
  // sparks belong to the planet, drawn only where no painting can come.
  drawOrbi(
    ctx,
    x,
    y,
    s,
    {
      ...paintedLook(look),
      pose,
      sleeping: look.state === "sleeping",
      working: look.state === "thinking" || look.state === "writing",
    },
    () => {
      if (aura) drawHalo(ctx, x, y, s, look.color, look.state);
      const satellite = satelliteFor(look.state, look.seed, t, still, isDark(box));
      drawAgent(ctx, x, y, s, {
        color: look.color,
        eyes: look.eyes,
        world: look.world,
        pose,
        satellite: satellite && !still ? { ...satellite, trail: trailOf(look.state) } : satellite,
        spin: still ? 0 : spinOf(t, look.seed),
        drift: still ? 0 : t * 0.006 + look.seed,
        after: decorate(agent, t, still),
      });
      if (aura && !still && look.state === "thinking") drawTwinkle(ctx, x, y, s, t + look.seed, isDark(box));
      if (aura) drawDone(ctx, x, y, s, e);
    },
  );
}

/** Each agent's last state, and when its work last ended (seconds on `clock`). */
const ended = new WeakMap<LiveAgent, { state: ReturnType<LiveAgent["look"]>["state"]; at: number }>();

/** Seconds since this agent's work ended (thinking or writing, then idle), or -1 when that isn't now. */
function sinceDone(agent: LiveAgent, state: ReturnType<LiveAgent["look"]>["state"]) {
  const now = clock() / 1000;
  const was = ended.get(agent);
  const at = was && (was.state === "thinking" || was.state === "writing") && state === "idle" ? now : (was?.at ?? -1);
  ended.set(agent, { state, at });
  return at < 0 || now - at > DONE_SECONDS ? -1 : now - at;
}

/** Whether finished work's sparks still play: the loop keeps this agent moving meanwhile. */
const celebrating = (agent: LiveAgent) => {
  const at = ended.get(agent)?.at ?? -1;
  return at >= 0 && clock() / 1000 - at <= DONE_SECONDS;
};

/** Orbit speed of the satellite per state (radians a second): fastest at work, held still while it waits on someone. */
const ORBIT_SPEED = { idle: 0.5, thinking: 1.1, writing: 3.2, waiting: 0, sleeping: 0.12 } as const;

/**
 * The satellite for a state at `t`: it circles the planet (faster at work), and while the agent waits on a person it
 * stops in front, signal red, sending out a ping. Still frames hold it in front. `dark`: the page's theme.
 */
export function satelliteFor(
  state: ReturnType<LiveAgent["look"]>["state"],
  seed: number,
  t: number,
  still: boolean,
  dark = true,
): DrawAgentOptions["satellite"] {
  if (state === "waiting") return { angle: 0.35, color: SATELLITE_COLORS.waiting, ping: still ? 0.5 : (t * 0.8) % 1 };
  // White on a dark page; on a light one the page's own ink, so it never vanishes.
  const color = state === "sleeping" ? "#9a9a94" : dark ? SATELLITE_COLORS.idle : "#2b2b29";
  return { angle: still ? 2.3 : seed * 1.9 + t * ORBIT_SPEED[state], color };
}

/** The pose for this frame, with a playing reaction's face and hop (a fraction of the body). */
function livePose(agent: LiveAgent, t: number, still: boolean): { pose: Pose; hop: number } {
  const look = agent.look();
  const gazing = !!gaze && !!agent.box.closest("[data-gaze]");
  const pose = poseFor(agent, still ? 0 : t, gazing, still);
  // A message's own reaction first, then the agent's moment (`moodKey`), on every face of it.
  const playing = agentReactionOf(look.reactionKey) ?? agentReactionOf(look.moodKey);
  if (!playing) return { pose, hop: 0 };
  const face = reactionPose(playing.kind, playing.elapsed, still);
  return { pose: { ...pose, ...face.pose }, hop: face.hop };
}

/**
 * The tile: the agent's sky fills the canvas; the planet floats in the middle,
 * smaller and lower with an accessory so it has room above (at every size: the
 * agent is always itself).
 */
function drawFramed(
  agent: LiveAgent,
  ctx: CanvasRenderingContext2D,
  size: number,
  dpr: number,
  t: number,
  still: boolean,
) {
  const { canvas, box } = agent;
  const s = Math.round(size * dpr);
  if (canvas.width !== s || canvas.height !== s) {
    canvas.width = s;
    canvas.height = s;
  }
  ctx.clearRect(0, 0, s, s);
  const look = agent.look();
  const color = typeof look.color === "string" ? look.color : undefined;
  const painted = paintedLook(look);
  const { pose, hop } = livePose(agent, t, still);
  if (
    !look.portrait &&
    look.orbitName !== undefined &&
    look.orbi?.startsWith("orb-") &&
    drawOrbitBody(
      ctx,
      s * 0.05,
      (0.05 - hop) * s,
      s * 0.9,
      {
        ...painted,
        key: look.moodKey,
        name: look.orbitName,
        pose,
        sleeping: look.state === "sleeping",
        working: look.state === "thinking" || look.state === "writing",
      },
      still ? 0 : t,
    )
  )
    return;
  if (paintedReady(painted) || paintedPending(painted)) {
    // A painted Orbi's tile is a smooth night in its own light (the pixel sky belongs to the drawn planet), and the
    // painting fills it, with no accessory or satellite.
    paintedTile(ctx, s, color);
    const inner = s * 0.8;
    const x = (s - inner) / 2;
    const y = (s - inner) / 2;
    drawPainted(ctx, x, y - hop * inner, inner, {
      ...painted,
      pose,
      sleeping: look.state === "sleeping",
      working: look.state === "thinking" || look.state === "writing",
    });
    return;
  }
  const sky = avatarSky(look.color, s, isDark(box));
  if (sky) {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(sky, 0, 0, s, s);
  }
  // The planet in the middle with room for its ring and satellite; lower and smaller under an accessory.
  const inner = s * (look.accessory ? 0.54 : 0.64);
  const x = (s - inner) / 2;
  const y = (s - inner) / 2 + (look.accessory ? s * 0.12 : 0);
  const satellite = satelliteFor(look.state, look.seed, t, still, isDark(box));
  drawAgent(ctx, x, y - hop * inner, inner, {
    color: look.color,
    eyes: look.eyes,
    world: look.world,
    pose,
    satellite,
    drift: still ? 0 : t * 0.006 + look.seed,
    after: decorate(agent, t, still),
  });
}

/** What sits on the body: its accessory, then a sleeping agent's zz (the body's darkest tone on a light page). */
function decorate(agent: LiveAgent, t: number, still: boolean): DrawAgentOptions["after"] {
  const look = agent.look();
  const accessory = look.accessory;
  const sleeping = look.state === "sleeping";
  if (!accessory && !sleeping) return undefined;
  const ink = sleeping ? (isDark(agent.box) ? EYE_COLOR : (bodyTones(look.color)[0] ?? EYE_COLOR)) : "";
  return (g, side, frame) => {
    if (accessory) drawAccessory(g, side, accessory, frame, still ? 0 : t, look.state === "thinking");
    if (sleeping) drawSleep(g, side, frame, ink, still ? undefined : t);
  };
}

/** Redraws every agent at once (a new theme changes their skies; the loop may be standing still). */
function redrawAll() {
  darkCache = new WeakMap();
  const t = clock() / 1000;
  for (const a of agents) drawLive(a, t);
}

let themeWatch: MutationObserver | null = null;
let paintedWatch = false;
function watchTheme() {
  // A painted Orbi's pictures came in: every agent is drawn again (the loop may be standing still).
  if (!paintedWatch) {
    paintedWatch = true;
    onPaintedReady(redrawAll);
  }
  if (themeWatch || typeof MutationObserver === "undefined" || typeof document === "undefined") return;
  themeWatch = new MutationObserver(redrawAll);
  // Subtree: a page can theme its own part (the landing's `data-theme`).
  themeWatch.observe(document.documentElement, { attributes: true, subtree: true, attributeFilter: PAINT_ATTRS });
}

/** How an agent moves in a frame: at the full rate, at rest's, or not at all. */
export type AgentMotion = "full" | "rest" | "still";

/**
 * How an agent moves now. Busy (at work, waiting on someone, making a face, following the gaze, under the pointer):
 * the full rate; at rest or asleep: rest's rate, so it stays alive (breath, glances, blinks, its faces). With no
 * input for a while (`idle`) an agent at work keeps the full rate and every other one rest's, so an Orbi on screen is
 * never frozen (owner 2026-12-08, ADR 0280). Never with reduced motion, nor with nobody looking.
 */
export function agentMotion(
  state: ReturnType<LiveAgent["look"]>["state"],
  on: { sight: Sight; reduced: boolean; reacting: boolean; gazing: boolean; hovered: boolean },
): AgentMotion {
  if (on.reduced) return "still";
  if (on.sight === "idle") return state === "thinking" || state === "writing" ? "full" : "rest";
  if (on.sight !== "present") return "still";
  if ((state !== "idle" && state !== "sleeping") || on.reacting || on.gazing || on.hovered) return "full";
  return "rest";
}

/** Its work ended since its last frame: the next frames play the sparks. */
const justEnded = (a: LiveAgent, state: ReturnType<LiveAgent["look"]>["state"]) => {
  const was = ended.get(a)?.state;
  return state === "idle" && (was === "thinking" || was === "writing");
};

const motionOf = (a: LiveAgent): AgentMotion => {
  const look = a.look();
  return agentMotion(look.state, {
    sight: sight(),
    reduced: reduced(),
    reacting:
      Boolean(look.reactionKey && reactions.has(look.reactionKey)) ||
      Boolean(look.moodKey && reactions.has(look.moodKey)) ||
      celebrating(a) ||
      justEnded(a, look.state),
    gazing: Boolean(gaze && a.box.closest("[data-gaze]")),
    hovered: hovered.has(a.box),
  });
};

function tick(now: number) {
  raf = 0;
  if (now - last >= ACTIVE_MS) {
    last = now;
    wanted = false;
    const rest = now - lastRest >= REST_MS;
    if (rest) lastRest = now;
    const t = now / 1000;
    // A full-screen menu is open (MenuOverlay): the app behind is blurred, so its avatars hold still
    // (each frame there would blur the whole screen again); the ones in the menu keep moving.
    const covered = typeof document !== "undefined" && document.documentElement.dataset.menuOverlay !== undefined;
    let restLeft = REST_BUDGET;
    let index = 0;
    const list = rest ? [...agents] : null;
    const order = list ? [...list.slice(restFrom % list.length), ...list.slice(0, restFrom % list.length)] : agents;
    for (const a of order) {
      index += 1;
      if (!visible.has(a.box)) continue;
      const motion = motionOf(a);
      if (motion === "still") {
        // It just stopped (back at rest, the pointer gone, nobody looking): its still frame.
        if (moving.delete(a)) drawLive(a, t);
        continue;
      }
      moving.add(a);
      wanted = true;
      if (covered && !a.box.closest(".ac-mo")) continue;
      if (motion === "full") drawLive(a, t);
      else if (rest && restLeft > 0) {
        restLeft -= 1;
        drawLive(a, t);
        // The budget ran out here: the next rest frame starts after this one.
        if (restLeft === 0 && list) restFrom = (restFrom + index) % list.length;
      }
    }
  }
  if (wanted) raf = requestAnimationFrame(tick);
}

/**
 * Starts the loop if it stands still: something may move now (an agent's state changed, the pointer came over one,
 * someone looks again). The first frame finds out; with nothing moving the loop stops again.
 */
export function wakeLiveAgents() {
  if (raf || !agents.size || typeof requestAnimationFrame !== "function") return;
  wanted = true;
  raf = requestAnimationFrame(tick);
}

let followsSight = false;

/** Starts drawing an agent; returns the cleanup. */
export function addLiveAgent(agent: LiveAgent): () => void {
  agents.add(agent);
  watchTheme();
  // Seen again: the loop starts (busy agents move); unseen, the next frame stills them and the loop stops.
  if (!followsSight) {
    followsSight = true;
    onSight(wakeLiveAgents);
  }
  if (typeof IntersectionObserver === "function") {
    observer ??= new IntersectionObserver((entries) => {
      let shown = false;
      for (const e of entries) {
        if (e.isIntersecting) {
          visible.add(e.target as HTMLElement);
          shown = true;
        } else visible.delete(e.target as HTMLElement);
      }
      if (shown) wakeLiveAgents();
    });
    observer.observe(agent.box);
  } else visible.add(agent.box);
  const enter = () => {
    hovered.add(agent.box);
    hoveredAt.set(agent.box, clock() / 1000);
    wakeLiveAgents();
  };
  const leave = () => hovered.delete(agent.box);
  agent.box.addEventListener("pointerenter", enter);
  agent.box.addEventListener("pointerleave", leave);
  if (typeof ResizeObserver === "function") {
    resizes ??= new ResizeObserver((entries) => {
      const t = clock() / 1000;
      // Every size first, while the layout is fresh, then the drawing: a canvas that changes size makes it stale.
      const boxes = entries.map((e) => e.target as HTMLElement);
      for (const box of boxes) sizes.set(box, box.clientWidth);
      for (const box of boxes) for (const a of agents) if (a.box === box) drawLive(a, t);
    });
    resizes.observe(agent.box);
  }
  drawLive(agent, typeof performance === "object" ? performance.now() / 1000 : 0);
  wakeLiveAgents();
  return () => {
    agents.delete(agent);
    moving.delete(agent);
    observer?.unobserve(agent.box);
    resizes?.unobserve(agent.box);
    agent.box.removeEventListener("pointerenter", enter);
    agent.box.removeEventListener("pointerleave", leave);
    sizes.delete(agent.box);
    visible.delete(agent.box);
    hovered.delete(agent.box);
  };
}
