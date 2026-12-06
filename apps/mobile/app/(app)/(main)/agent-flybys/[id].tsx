import { useLocalSearchParams } from "expo-router";
import { FlybysScreen } from "@/features/agents/FlybysScreen";

/** An agent's goals and fly-bys (ADR 0276), as the web's two cards on its Overview. */
export default function AgentFlybysRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <FlybysScreen agentId={id ?? ""} />;
}
