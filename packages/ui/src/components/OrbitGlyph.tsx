import { type CSSProperties, type HTMLAttributes, type ReactNode, useEffect, useRef } from "react";
import { orbitColors } from "../agent/orbit-rings";
import { cx } from "../cx";
import { onScreenNow } from "../device";
import type { AgentAppearance } from "./AgentLook";

/** A working agent, marked by one quiet activity dot rather than an orbit around its face. */
export function OrbitGlyph({
  appearance,
  children,
  className,
  style,
  ...rest
}: HTMLAttributes<HTMLSpanElement> & { appearance?: AgentAppearance; children: ReactNode }) {
  const host = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const observer = new IntersectionObserver((entries) => {
      const onScreen = onScreenNow(entries);
      if (onScreen !== undefined) node.dataset.paused = String(!onScreen);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const light = orbitColors(appearance?.color);
  const dark = orbitColors(appearance?.color, true);
  return (
    <span
      ref={host}
      className={cx("ac-orbit", className)}
      style={{ "--orbit-lh": light.head, "--orbit-dh": dark.head, ...style } as CSSProperties}
      {...rest}
    >
      {children}
      <span className="ac-orbit__activity" aria-hidden="true" />
    </span>
  );
}
