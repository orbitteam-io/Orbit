import { useLocalSearchParams } from "expo-router";
import { BrainScreen } from "@/features/brain/BrainScreen";

/** Ask the Handbook and My notes (ADR 0310, addendum of 2026-12-09), pushed from the Handbook's home. */
export default function WikiBrainRoute() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  return <BrainScreen initialTab={tab === "ask" ? "ask" : "notes"} />;
}
