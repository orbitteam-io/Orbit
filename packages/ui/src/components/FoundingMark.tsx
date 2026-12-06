import { cx } from "../cx";
import { Icon } from "../icons/Icon";

/**
 * The Founding Orbis badge (ADR 0278): a star and its words, in Orbit's violet. Never color alone: the words are
 * always there, shown as a chip, or as the star's accessible name and tip where a row has room for the star only
 * (`compact`). The words come from the caller, in the person's language.
 */
export function FoundingMark({
  label,
  compact = false,
  className,
}: {
  /** "Founding Orbis". */
  label: string;
  /** The star alone, its words as its name and tip: a members column's row. */
  compact?: boolean;
  className?: string;
}) {
  if (compact)
    return (
      <span className={cx("ac-founding ac-founding--compact", className)} role="img" aria-label={label} title={label}>
        <Icon name="star" size={14} />
      </span>
    );
  return (
    <span className={cx("ac-chip ac-founding", className)}>
      <Icon name="star" size={14} />
      <span className="ac-chip__text">{label}</span>
    </span>
  );
}
