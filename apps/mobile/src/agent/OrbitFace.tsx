import { orbitColors } from "@cyryx-orbit/ui/agent/orbit";
import { type ReactNode, useCallback, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  type FrameInfo,
  type SharedValue,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { useReducedMotion, useTheme } from "@/ui/theme";
import { livingStill, useLivePaused } from "./live";

const ACTIVITY_FPS = 30;
const ACTIVITY_STEP_MS = 1000 / ACTIVITY_FPS;
const MAX_STEP_MS = 100;

function useActivityClock(active: boolean): SharedValue<number> {
  const clock = useSharedValue(0);
  const last = useSharedValue<number | null>(null);
  const frame = useFrameCallback(
    useCallback(
      (info: FrameInfo) => {
        "worklet";
        if (livingStill.value) return;
        const now = info.timestamp;
        const before = last.value;
        last.value = now;
        if (before == null || now - before < ACTIVITY_STEP_MS) return;
        clock.value += Math.min(now - before, MAX_STEP_MS);
      },
      [clock, last],
    ),
    false,
  );

  useEffect(() => {
    last.value = null;
    frame.setActive(active);
  }, [active, frame, last]);
  return clock;
}

/** A working agent, marked by one quiet activity dot rather than a ring around its face. */
export function OrbitFace({ color, size, children }: { color?: string; size: number; children: ReactNode }) {
  const { scheme, colors } = useTheme();
  const reduced = useReducedMotion();
  const paused = useLivePaused();
  const clock = useActivityClock(!reduced && !paused);
  const activity = orbitColors(color, scheme === "dark").head;
  const dot = Math.max(6, Math.min(10, Math.round(size * 0.22)));
  const activityStyle = useAnimatedStyle(() => {
    if (reduced) return { opacity: 0.82, transform: [{ scale: 1 }] };
    const phase = (clock.value % 1600) / 1600;
    const pulse = (1 - Math.cos(phase * Math.PI * 2)) / 2;
    return { opacity: 0.82 - pulse * 0.2, transform: [{ scale: 1 - pulse * 0.12 }] };
  }, [reduced]);

  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {children}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.activity,
          {
            width: dot,
            height: dot,
            borderRadius: dot / 2,
            borderColor: colors.surface,
            backgroundColor: activity,
          },
          activityStyle,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  activity: {
    position: "absolute",
    right: -1,
    bottom: 1,
    borderWidth: 1.5,
    shadowColor: "#000000",
    shadowOpacity: 0.28,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
  },
});
