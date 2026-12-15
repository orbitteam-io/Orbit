import { bobOf, spinOf } from "@cyryx-orbit/ui/agent/aura";
import {
  type AgentColorName,
  type BodyFrame,
  bodyTones,
  type Ctx2D,
  drawAccessory,
  drawAgent,
  drawnKey,
  drawSleep,
  type Expression,
  EYE_COLOR,
  gradientOf,
  mixHex,
} from "@cyryx-orbit/ui/agent/engine";
import { drawOrbi, onPaintedReady, orbiWayOf, paintedPending, paintedReady } from "@cyryx-orbit/ui/agent/painted";
import { avatarSkyCell, avatarSkyCells, avatarSkyTones } from "@cyryx-orbit/ui/sky/avatar";
import { Canvas, createPicture, Picture, type SkPicture } from "@shopify/react-native-skia";
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { PixelRatio, StyleSheet, View } from "react-native";
import { useSharedValue } from "react-native-reanimated";
import { useReducedMotion, useTheme } from "@/ui/theme";
import { frameClock } from "./clock";
import { useFacesAwake, useLivePaused } from "./live";
import type { AgentLookInput } from "./looks";
import { useOrbiMoodFace } from "./moods";
import { loadPaintedOrbis } from "./painted-images";
import { type AgentMode, agentLayout, framedByDefault, framedLayout, poseFor, STILL_T, seedOf } from "./poses";
import { asCtx, compile, RecordingContext } from "./recorder";
import { replay } from "./skia-ctx";

export interface AgentAvatarProps {
  agent: AgentLookInput;
  /** Box size in points (the body sits at the bottom; room above for an accessory). */
  size: number;
  mode?: AgentMode;
  /** Use the full animation rate by default. Dense lists request a lower rate with false. */
  live?: boolean;
  /** The agent's name, for screen readers. */
  name?: string;
  /**
   * The agent standing in its own pixel sky, in a rounded tile (like the web's framed avatar). Default:
   * framed from 20 to 63pt; the tiny faces and the big hero stand on their own.
   */
  framed?: boolean;
  /** Holds one face (the sign-in screens: eyes shut while a password is typed); writing still wins. */
  expression?: Expression;
  /**
   * Where it looks for a moment, up or down the screen (at a field being typed in, at a newcomer's row): the eyes and
   * the head turn that way and hold, instead of wandering.
   */
  gaze?: Gaze;
  /** Only its sky, no body (framed only): out on a routine, it comes back into the frame when the run ends. */
  bodyless?: boolean;
  /** The tile's corner (framed only). Default 30% of the side; `size / 2` inside a fully round pill. */
  radius?: number;
}

/** Counts the painted Orbis' arrivals (ADR 0280); the pictures start decoding with the first face. */
let paintedCount = 0;
/** Which painted Orbis are in, as a number that grows with each arrival (stills recorded before are drawn again). */
const paintedWatchers = new Set<() => void>();
let paintedHeard = false;
export const paintedVersion = () => paintedCount;
export function subscribePainted(fn: () => void): () => void {
  if (!paintedHeard) {
    paintedHeard = true;
    onPaintedReady(() => {
      paintedCount += 1;
      for (const watcher of paintedWatchers) watcher();
    });
    loadPaintedOrbis();
  }
  paintedWatchers.add(fn);
  return () => {
    paintedWatchers.delete(fn);
  };
}

/** Up or down the screen. */
export type Gaze = "up" | "down";

/** The eyes and the head turned toward `gaze` (fractions of the body, as the engine's `look` and `turn`). */
const GAZE: Record<Gaze, { look: [number, number]; turn: [number, number] }> = {
  up: { look: [0, -0.14], turn: [0, -0.35] },
  down: { look: [0, 0.14], turn: [0, 0.35] },
};

/**
 * One frame of an agent as drawing commands (the engine draws, the recorder keeps the commands). `extra.px`: screen
 * pixels per unit of `size` (the screen's scale when `size` is in points). The engine's thinnest line, its pixel
 * snapping and its overlaps are in canvas pixels, as on the web's canvas, so it draws at that scale: in points, the
 * eyes' 1.4 floor came out three times as thick, and on a 13pt face the two arcs of happy or closed eyes met in one bar.
 */
export function agentFrame(
  agent: AgentLookInput,
  size: number,
  mode: AgentMode,
  t: number,
  seed: number,
  reduced: boolean,
  frame?: { dark: boolean },
  expression?: Expression,
  dark = frame?.dark ?? false,
  extra?: { gaze?: Gaze | undefined; bodyless?: boolean | undefined; sky?: boolean | undefined; px?: number },
) {
  // The paintings start decoding with the first face drawn, so no face draws the earlier planet while they come.
  loadPaintedOrbis();
  const color = typeof agent.color === "string" ? agent.color : undefined;
  // A painted Orbi (ADR 0280): its world picks the body, its color tints it, its eyes rest their own way and nothing
  // is worn over the painting (no accessory); no satellite or zz, and its tile is a smooth night, not the drawn planet's pixel sky.
  const painted = {
    name: agent.name,
    color,
    world: agent.world,
    orbi: agent.orbi,
    portrait: agent.portrait,
    eyes: agent.eyes,
    accessory: agent.accessory && agent.accessory !== "none" ? agent.accessory : undefined,
    navigator: agent.navigator,
  };
  const paintedLook = paintedReady(painted) || paintedPending(painted);
  const accessory = agent.accessory && agent.accessory !== "none" ? agent.accessory : undefined;
  const box = frame ? framedLayout(size, Boolean(accessory)) : agentLayout(size, Boolean(accessory));
  const rec = new RecordingContext();
  if (frame && extra?.sky !== false) {
    if (paintedLook) drawNight(rec, color, size);
    else drawSky(rec, agent.color, size, frame.dark);
  }
  // Away on a routine: the frame keeps its sky and waits for it.
  if (frame && extra?.bodyless) return compile(rec.commands);
  const base = poseFor(mode, t, seed, reduced, orbiWayOf(painted));
  const looked = extra?.gaze ? { ...base, ...GAZE[extra.gaze] } : base;
  const px = extra?.px ?? 1;
  // Moving, the surface sways as the planet turns, and at work the body floats up and down a little (the web's
  // `bobOf`, upward only: the body stands on the box's bottom edge).
  const moves = !reduced && t !== STILL_T;
  const lift = moves && (mode === "run" || mode === "think") ? bobOf(t, seed) * 0.5 + 0.009 : 0;
  rec.save();
  rec.scale(1 / px, 1 / px);
  const pose = expression ? { ...looked, expression, blink: false } : looked;
  const after = (ctx: Ctx2D, side: number, body: BodyFrame) => {
    if (box.withAccessory && accessory) drawAccessory(ctx, side, accessory, body, t, mode === "run");
    // A sleeping agent's zz: the body's darkest tone on a light page, white on a dark one.
    if (mode === "sleep")
      drawSleep(
        ctx,
        side,
        body,
        dark ? EYE_COLOR : (bodyTones(agent.color)[0] ?? EYE_COLOR),
        // A still frame shows both z's.
        reduced || t === STILL_T ? undefined : t,
      );
  };
  // The painted Orbi (ADR 0280), as on the web: nothing while its pictures load, the drawn planet only where none can.
  drawOrbi(
    rec as unknown as CanvasRenderingContext2D,
    box.x * px,
    (box.y - lift * box.inner) * px,
    box.inner * px,
    { ...painted, pose, sleeping: mode === "sleep", working: mode === "run" || mode === "think", size: "s" },
    () =>
      drawAgent(asCtx(rec), box.x * px, (box.y - lift * box.inner) * px, box.inner * px, {
        color: agent.color,
        eyes: agent.eyes,
        world: agent.world,
        cells: box.cells,
        spin: moves ? spinOf(t, seed) : 0,
        pose,
        after,
      }),
  );
  rec.restore();
  return compile(rec.commands);
}

/** A painted Orbi's tile: deep space with a soft glow of its own color in the middle (the web's `paintedTile`). */
function drawNight(rec: RecordingContext, color: string | undefined, size: number) {
  const [c1] = gradientOf(color as AgentColorName | undefined);
  rec.fillStyle = "#070b16";
  rec.fillRect(0, 0, size, size);
  rec.save();
  rec.globalAlpha = 0.55;
  rec.shadowColor = mixHex(c1, "#070b16", 0.4);
  rec.shadowBlur = size * 0.35;
  rec.fillStyle = mixHex(c1, "#070b16", 0.6);
  rec.beginPath();
  rec.arc(size / 2, size * 0.48, size * 0.3, 0, Math.PI * 2);
  rec.fill();
  rec.restore();
}

/** The tile's sky (`@cyryx-orbit/ui/sky/avatar`): a Bayer dither from the top tone to the bottom one. */
function drawSky(rec: RecordingContext, color: AgentLookInput["color"], size: number, dark: boolean) {
  const [top, bottom] = avatarSkyTones(color, dark);
  const n = avatarSkyCells(size * 2);
  const cell = size / n;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      rec.fillStyle = avatarSkyCell(x, y, n) ? bottom : top;
      rec.fillRect(x * cell, y * cell, cell, cell);
    }
}

/**
 * Pictures kept across mounts, most recently used last: a face scrolled back into view, the same agent in many rows,
 * a sky under every frame of a living face. Recording one costs hundreds of rects and a path parse each.
 */
const KEPT = 400;
const skies = new Map<string, SkPicture>();
const stills = new Map<string, SkPicture>();
/**
 * A living face's latest frames, by the face and the clock's moment: every face shares the one clock, so the same agent
 * at the same size in two places (its row and the working line, its DM's header) records each frame once. A few
 * moments' worth, the oldest dropped.
 */
const FRAMES_KEPT = 48;
const frames = new Map<string, SkPicture>();
function kept(map: Map<string, SkPicture>, key: string, make: () => SkPicture, max = KEPT): SkPicture {
  const hit = map.get(key);
  if (hit) {
    map.delete(key);
    map.set(key, hit);
    return hit;
  }
  const made = make();
  map.set(key, made);
  const oldest = map.size > max ? map.keys().next().value : undefined;
  if (oldest !== undefined) map.delete(oldest);
  return made;
}

function AgentAvatarView({
  agent,
  size,
  mode = "idle",
  live = true,
  name,
  framed,
  gaze,
  bodyless = false,
  radius,
  expression: held,
}: AgentAvatarProps) {
  const reduced = useReducedMotion();
  // A moment of its work (an approval, a task done or failed) wins over a held face for its second or two.
  const mood = useOrbiMoodFace(agent.id);
  const expression = mood ?? held;
  const { scheme, colors: c } = useTheme();
  // Which painted Orbis are in: a face recorded before its pictures came is drawn again with them.
  const painted = useSyncExternalStore(subscribePainted, paintedVersion, paintedVersion);
  const tile = framed ?? framedByDefault(size);
  const dark = scheme === "dark";
  const { t: tr } = useTranslation();
  const { color, eyes, accessory, world, orbi, portrait, id, navigator } = agent;
  const bodyName = agent.name ?? name;
  const seed = useMemo(() => seedOf(id ?? `${color}:${eyes}:${accessory ?? ""}`), [id, color, eyes, accessory]);
  // Living while it is on a screen that shows (`LivePause`), with motion allowed, once faces have woken after the
  // launch (`useFacesAwake`); otherwise its still frame.
  const paused = useLivePaused();
  const awake = useFacesAwake();
  const running = !reduced && !paused && awake;
  // By the colors it resolves to: `sky` follows the workspace's accent.
  const drawn = drawnKey(color);
  // The sky never moves: drawn once per color, size and theme (`drawn`: what `color` draws as now), under every frame.
  const sky = useMemo(() => {
    if (!tile) return null;
    return kept(skies, `${drawn}|${size}|${dark}`, () => {
      const rec = new RecordingContext();
      drawSky(rec, color, size, dark);
      const ops = compile(rec.commands);
      return createPicture((canvas) => replay(canvas, ops), { width: size, height: size });
    });
  }, [color, drawn, size, dark, tile]);
  // Drawn in the screen's pixels, as the web draws its canvas (see `agentFrame`).
  const px = PixelRatio.get();
  const draw = useCallback(
    (t: number) => {
      const frame = agentFrame(
        { color, eyes, accessory, world, orbi, portrait, navigator, name: bodyName },
        size,
        mode,
        t,
        seed,
        reduced,
        tile ? { dark } : undefined,
        expression,
        dark,
        { gaze, bodyless, sky: false, px },
      );
      return createPicture((canvas) => replay(canvas, frame), { width: size, height: size });
    },
    [
      color,
      eyes,
      accessory,
      world,
      orbi,
      portrait,
      navigator,
      bodyName,
      size,
      mode,
      seed,
      reduced,
      tile,
      dark,
      expression,
      gaze,
      bodyless,
      px,
    ],
  );
  // What shapes the face but the moment: its still frame, and each living frame with the moment.
  const faceKey = [
    drawn,
    eyes,
    accessory ?? "",
    world ?? "",
    orbi ?? "",
    portrait ?? "",
    navigator,
    bodyName,
    size,
    mode,
    seed,
    reduced,
    tile,
    dark,
    expression ?? "",
    gaze ?? "",
    bodyless,
    px,
    painted,
  ].join("|");
  // A still face is the same picture wherever it shows: kept, never recorded again on the next mount.
  const still = useMemo(() => kept(stills, faceKey, () => draw(STILL_T)), [faceKey, draw]);
  // A living face's frame, put on its canvas by the clock with no render of its own (25 a second, several faces on
  // a screen): the frame is recorded, or taken from another face of the same agent at the same moment, and handed to
  // Skia as a value.
  // Mounted living, it starts on the clock's moment, never on its still frame for the frame before the clock's next.
  const [first] = useState(() => {
    if (!running) return { at: null, picture: still };
    const at = frameClock.time();
    return { at, picture: kept(frames, `${faceKey}|${at}`, () => draw(at), FRAMES_KEPT) };
  });
  const firstAt = useRef<number | null>(first.at);
  const moving = useSharedValue<SkPicture>(first.picture);
  useLayoutEffect(() => {
    if (!running) return;
    // Keep long lists expressive on the shared clock, recording at most eight frames per second.
    let lastBucket = -1;
    const show = (t: number) => {
      const bucket = Math.floor(t * 8);
      if (!live && lastBucket === bucket) return;
      lastBucket = bucket;
      moving.value = kept(frames, `${faceKey}|${t}`, () => draw(t), FRAMES_KEPT);
    };
    show(firstAt.current ?? frameClock.time());
    firstAt.current = null;
    return frameClock.subscribe(show);
  }, [running, faceKey, draw, moving, live]);
  const label = name
    ? tr(mode === "run" ? "mobile.a11y.agentWorking" : "mobile.a11y.agent", { name })
    : tr("mobile.a11y.agentPlain");
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={[
        { width: size, height: size },
        tile && {
          borderRadius: radius ?? size * 0.3,
          overflow: "hidden",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: c.line,
        },
      ]}
    >
      <Canvas style={{ width: size, height: size }}>
        {sky ? <Picture picture={sky} /> : null}
        <Picture picture={running ? moving : still} />
      </Canvas>
    </View>
  );
}

/**
 * An agent, drawn by the shared engine (`@cyryx-orbit/ui/agent/engine`) on a Skia canvas: never any
 * other way. Living agents share one ~25 fps clock; with reduced motion, an off-screen
 * screen or the app in the background they hold a still frame.
 */
export const AgentAvatar = memo(
  AgentAvatarView,
  (a, b) =>
    a.size === b.size &&
    a.mode === b.mode &&
    a.live === b.live &&
    a.name === b.name &&
    a.framed === b.framed &&
    a.expression === b.expression &&
    a.gaze === b.gaze &&
    a.bodyless === b.bodyless &&
    a.radius === b.radius &&
    a.agent.color === b.agent.color &&
    a.agent.eyes === b.agent.eyes &&
    a.agent.accessory === b.agent.accessory &&
    a.agent.world === b.agent.world &&
    a.agent.orbi === b.agent.orbi &&
    a.agent.portrait === b.agent.portrait &&
    a.agent.name === b.agent.name &&
    a.agent.navigator === b.agent.navigator &&
    a.agent.id === b.agent.id,
);
