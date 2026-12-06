import type { BrowserTrailKind } from "@cyryx-orbit/client";
import { type AgentColorName, gradientOf } from "@cyryx-orbit/ui/agent/engine";
import { Canvas, createPicture, PaintStyle, PathOp, Picture, Skia, type SkPaint } from "@shopify/react-native-skia";
import { memo, useMemo } from "react";
import { View } from "react-native";
import { useTheme } from "@/ui/theme";
import { type CellRun, MARK_W, markCells, STRIP_ROWS, stripCells, stripWidth, TRAIL_CELL } from "./trail-pixels";

/**
 * The band's marks after a run (./trail-pixels.ts, the web's drawings) on Skia canvases, as soft rounded shapes. Decorative: the
 * card's words say what they show, so screen readers skip them.
 */

const paints = new Map<string, SkPaint>();
/** Smooth, with every corner of a run's shape rounded: columns read as rounded bars, a lone cell as a soft dot. */
function cellPaint(color: string): SkPaint {
  let p = paints.get(color);
  if (!p) {
    p = Skia.Paint();
    p.setAntiAlias(true);
    p.setStyle(PaintStyle.Fill);
    p.setColor(Skia.Color(color));
    const round = Skia.PathEffect.MakeCorner(0.45);
    if (round) p.setPathEffect(round);
    paints.set(color, p);
  }
  return p;
}

/** A run's cells as one outline: each cell a hair wider so touching cells overlap, then merged into one shape. */
function runPath(cells: readonly number[]) {
  let d = "";
  for (let i = 0; i + 1 < cells.length; i += 2) d += `M${cells[i]} ${cells[i + 1]}h1.02v1.02h-1.02Z`;
  const path = Skia.Path.MakeFromSVGString(d);
  if (!path) return null;
  return Skia.Path.MakeFromOp(path, Skia.Path.Make(), PathOp.Union) ?? path;
}

const hidden = { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" as const };

/** Cell runs drawn at `cx` × `cy` points per cell, in a `width` × `height` box (also the agent's month). */
export function CellCanvas({
  runs,
  width,
  height,
  cx,
  cy = cx,
}: {
  runs: CellRun[];
  width: number;
  height: number;
  cx: number;
  cy?: number;
}) {
  const picture = useMemo(
    () =>
      createPicture(
        (canvas) => {
          canvas.scale(cx, cy);
          for (const run of runs) {
            const path = runPath(run.cells);
            if (path) canvas.drawPath(path, cellPaint(run.color));
          }
        },
        { width, height },
      ),
    [runs, width, height, cx, cy],
  );
  return (
    <Canvas style={{ width, height }}>
      <Picture picture={picture} />
    </Canvas>
  );
}

function useTones() {
  const { colors } = useTheme();
  return { raised: colors.raised, danger: colors.danger };
}

/** The steps as pixel columns, oldest left (the card's summary line). */
export const TrailStrip = memo(function TrailStrip({
  kinds,
  color,
}: {
  kinds: BrowserTrailKind[];
  color: AgentColorName;
}) {
  const { raised, danger } = useTones();
  const key = kinds.join(",");
  // By the colors it resolves to: `sky` follows the workspace's accent.
  const [top, bottom] = gradientOf(color);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the kinds
  const runs = useMemo(() => stripCells(kinds, [top, bottom], { raised, danger }), [key, top, bottom, raised, danger]);
  const w = stripWidth(kinds.length) * TRAIL_CELL;
  const h = STRIP_ROWS * TRAIL_CELL;
  return (
    <View style={{ width: w, height: h }} {...hidden}>
      <CellCanvas runs={runs} width={w} height={h} cx={TRAIL_CELL} />
    </View>
  );
});

/** One step's column, marking its line in the list. */
export const TrailMark = memo(function TrailMark({ kind, color }: { kind: BrowserTrailKind; color: AgentColorName }) {
  const { raised, danger } = useTones();
  const [top, bottom] = gradientOf(color);
  const runs = useMemo(() => markCells(kind, [top, bottom], { raised, danger }), [kind, top, bottom, raised, danger]);
  const w = MARK_W * TRAIL_CELL;
  const h = STRIP_ROWS * TRAIL_CELL;
  return (
    <View style={{ width: w, height: h }} {...hidden}>
      <CellCanvas runs={runs} width={w} height={h} cx={TRAIL_CELL} />
    </View>
  );
});
