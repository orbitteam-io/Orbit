import type { DashboardSummary } from "@cyryx-orbit/client";
import { Icon, starRandom, useDarkTheme, widgetTileVars } from "@cyryx-orbit/ui";
import { BOARD_COLUMNS } from "@cyryx-orbit/ui/widgets/spec";
import type { CSSProperties } from "react";
import { useOrg } from "@/components/org-context";
import { colorOf } from "@/components/Sky";
import { useDirectory } from "@/hooks/useDirectory";

/**
 * A board's thumbnail on the Dashboards list (ADR 0135 §14): its first widgets as small tiles, each in the tones of
 * the agent that looks after it (the stroke and the 2px dither of its charts), as wide as the widget. An empty board
 * shows one dashed tile. Behind them, a night sky with the board's signal: a line drawn in the color of the agent that
 * keeps its first widget. Decorative: the card's title and line say what it is.
 */
export function DashboardThumb({ thumbs }: { thumbs: DashboardSummary["thumbs"] }) {
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const dark = useDarkTheme();
  const first = thumbs[0];
  const tone = first ? colorOf(dir.anyAgent(first.agentId)) : undefined;
  const style = { gridTemplateColumns: `repeat(${BOARD_COLUMNS}, 1fr)`, ...(tone ? { "--db-tone": tone } : {}) };
  return (
    <span className="db-thumb" aria-hidden="true" style={style as CSSProperties}>
      {thumbs.length > 0 && <Signal seed={thumbs.reduce((n, th) => n * 7 + th.w, thumbs.length)} />}
      {thumbs.length === 0 ? (
        <i className="db-thumb__tile db-thumb__tile--empty" style={{ gridColumn: `span ${BOARD_COLUMNS}` }}>
          <Icon name="grid" size={18} />
        </i>
      ) : (
        thumbs.map((thumb, i) => (
          <i
            // biome-ignore lint/suspicious/noArrayIndexKey: the first widgets in their order, never reordered here
            key={i}
            className="db-thumb__tile"
            style={{ gridColumn: `span ${thumb.w}`, ...widgetTileVars(colorOf(dir.anyAgent(thumb.agentId)), dark) }}
          />
        ))
      )}
    </span>
  );
}

/** The board's signal: a smooth line rising left to right, the same for the same board. */
function Signal({ seed }: { seed: number }) {
  const rand = starRandom(seed);
  const points = Array.from({ length: 6 }, (_, i) => [i * 60, 78 - i * 9 - rand() * 22] as const);
  const d = points.reduce((path, [x, y], i) => {
    if (i === 0) return `M${x} ${y}`;
    const [px, py] = points[i - 1] ?? [0, 0];
    return `${path} C${px + 30} ${py} ${x - 30} ${y} ${x} ${y}`;
  }, "");
  return (
    <svg className="db-thumb__signal" viewBox="0 0 300 96" preserveAspectRatio="none" aria-hidden="true">
      <path d={d} pathLength={100} />
    </svg>
  );
}
