import { useLocalSearchParams } from "expo-router";
import { GoalScreen } from "@/features/agents/FlybysScreen";

/** One of an agent's goals, new (no `goal`) or to change (ADR 0276). */
export default function AgentGoalRoute() {
  const { id, goal } = useLocalSearchParams<{ id: string; goal?: string }>();
  return <GoalScreen agentId={id ?? ""} goalId={goal ?? null} />;
}
