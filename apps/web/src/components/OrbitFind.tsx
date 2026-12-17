import { Icon } from "@cyryx-orbit/ui";
import { useRef } from "react";
import "./orbit-find.css";

const folded = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{Mark}/gu, "")
    .toLowerCase();
export function matchesOrbit(fields: readonly (string | undefined | null)[], input: string) {
  if (!input.trim()) return true;
  const haystack = folded(fields.filter(Boolean).join(" "));
  return folded(input.trim())
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}
export function OrbitFind({
  label,
  value,
  change,
  resetLabel,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  resetLabel: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="orb-find">
      <Icon name="search" size={16} />
      <input
        ref={input}
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            change("");
          }
        }}
      />
      {value && (
        <button
          type="button"
          aria-label={resetLabel}
          onClick={() => {
            change("");
            input.current?.focus();
          }}
        >
          <Icon name="close" size={16} />
        </button>
      )}
    </div>
  );
}
