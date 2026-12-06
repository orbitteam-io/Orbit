import { cx } from "../cx";
import type { BadgePresence } from "../presence/badge";

export type { BadgePresence } from "../presence/badge";

export interface PresenceBadgeProps {
  presence: BadgePresence;
  /** `sm` 11 px with its ring (faces up to 36 px: the sidebar, lists, messages), `lg` 16 px (56 px faces and larger). */
  size?: "sm" | "lg";
  /** The ring in the surface's color (`--presence-ring`); off where the badge stands alone (a row's lead). */
  ring?: boolean;
  className?: string;
}

const SIDE = { sm: 11, lg: 16 } as const;

/**
 * The presence badge (ADR 0084): a round dot in the presence's color, cut from the face by a ring in the surface's
 * color, with a small white mark (busy: a bar; away: a clock's hands; at work: three dots; waiting on you: a ring), an
 * outline for offline
 * and a dashed one for hidden. Colors come from the stylesheet (`.ac-presence`), so it follows the theme. Hidden from
 * screen readers: words beside it say the presence.
 */
export function PresenceBadge({ presence, size = "sm", ring = true, className }: PresenceBadgeProps) {
  const hollow = presence === "offline" || presence === "hidden";
  const r = ring ? 4.25 : 5.5;
  return (
    <svg
      className={cx("ac-presence", className)}
      data-presence={presence}
      viewBox="0 0 11 11"
      width={SIDE[size]}
      height={SIDE[size]}
      aria-hidden="true"
      focusable="false"
    >
      {ring && <circle className="ac-presence__ring" cx="5.5" cy="5.5" r="5.5" />}
      {hollow ? (
        <circle
          className="ac-presence__outline"
          cx="5.5"
          cy="5.5"
          r={r - 0.6}
          strokeWidth="1.2"
          strokeDasharray={presence === "hidden" ? "1.6 1.4" : undefined}
        />
      ) : (
        <circle className="ac-presence__base" cx="5.5" cy="5.5" r={r} />
      )}
      {presence === "busy" && (
        <rect className="ac-presence__mark" x="3.25" y="4.85" width="4.5" height="1.3" rx="0.65" />
      )}
      {presence === "away" && <path className="ac-presence__mark" d="M4.85 3.4h1.3v2.45h1.6v1.3h-2.9z" />}
      {presence === "working" &&
        [3.6, 5.5, 7.4].map((x) => <circle key={x} className="ac-presence__mark" cx={x} cy="5.5" r="0.7" />)}
      {presence === "waiting" && <circle className="ac-presence__hole" cx="5.5" cy="5.5" r="1.4" />}
    </svg>
  );
}
