import type { AgentColorName } from "@cyryx-orbit/ui/agent/engine";
import { useMemo } from "react";
import { View } from "react-native";
import Animated, { type CSSKeyframesRule, css } from "react-native-reanimated";
import { useReducedMotion, useTheme } from "@/ui/theme";
import { useLivePaused } from "./live";
import { loopStyle } from "./loop";
import { ORBIT_ROUND_MS, orbitCells, orbitDelay, orbitRound, orbitTones } from "./orbit";

export interface PixelOrbitProps {
  color: AgentColorName;
  /** Side in points (default 12). */
  size?: number;
  /** Held on its first frame (a pull not yet let go): it turns once the work starts. */
  still?: boolean;
}

/** One round per agent tone and surface, shared by every orbit drawn in it. */
const rounds = new Map<string, CSSKeyframesRule>();
function roundOf(color: AgentColorName, surface: string): CSSKeyframesRule {
  const key = `${color}|${surface}`;
  let round = rounds.get(key);
  if (!round) {
    const { lead, faint } = orbitTones(color, surface);
    round = css.keyframes(orbitRound(lead, faint));
    rounds.set(key, round);
  }
  return round;
}

/**
 * The orbit (working, loading) in the agent's tones: eight dots on a ring, the head walking it a step every 110 ms, two
 * dots trailing it. It turns on the UI thread (each cell a CSS animation a step behind the one before), in step with every
 * other orbit on screen; it holds its first frame while `still` and with reduced motion, and stops where it is on a
 * screen that isn't showing (`LivePause`).
 */
export function PixelOrbit({ color, size = 12, still = false }: PixelOrbitProps) {
  const { colors } = useTheme();
  const reduced = useReducedMotion();
  const paused = useLivePaused();
  const turning = !reduced && !still;
  // When it starts turning: where the round is then, so it turns in step with the orbits already turning.
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again each time it starts turning
  const startedAt = useMemo(() => Date.now(), [turning]);
  const round = turning ? roundOf(color, colors.bg) : null;
  // Each step of the ring is a round dot on a circle: the eight cells' directions, at one radius.
  const dot = Math.max(1.5, size * 0.24);
  const radius = (size - dot) / 2;
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {orbitCells(color, colors.bg, 0).map((c, k) => {
        const a = Math.atan2(c.y - 1, c.x - 1);
        return (
          <Animated.View
            key={`${c.x}-${c.y}`}
            style={[
              {
                position: "absolute",
                left: size / 2 + radius * Math.cos(a) - dot / 2,
                top: size / 2 + radius * Math.sin(a) - dot / 2,
                width: dot,
                height: dot,
                borderRadius: dot / 2,
                backgroundColor: c.color,
                opacity: c.opacity,
              },
              round ? loopStyle(round, ORBIT_ROUND_MS, "step-end", orbitDelay(k, startedAt), paused) : null,
            ]}
          />
        );
      })}
    </View>
  );
}
