import { ActivityScreen } from "@/features/activity/ActivityScreen";
import { useTabRootShown } from "@/features/launch/tab-root";

/**
 * Atividade (deep link `orbit://activity`).
 * Drawn once shown or once the app has launched (`useTabRootShown`).
 */
export default function ActivityTab() {
  return useTabRootShown() ? <ActivityScreen /> : null;
}
