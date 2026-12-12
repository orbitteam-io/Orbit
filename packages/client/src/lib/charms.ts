import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "../api/context";
import { errorCode } from "./errors";

export const cleanCharmCode = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^A-HJ-NP-Z]/g, "")
    .slice(0, 6);
export function charmError(e: unknown) {
  const reason = typeof e === "string" ? e : errorCode(e);
  switch (reason) {
    case "invalid_code":
      return "devices.charm.invalid";
    case "no_agents":
      return "devices.charm.none";
    case "rate_limited":
    case "limit":
    case "voice.limit":
      return "devices.charm.limit";
    case "voice.plan":
    case "voice.unavailable":
      return "devices.charm.off";
    case "silent":
    case "voice.bad_duration":
    case "transcription":
      return "devices.charm.retry";
    case "open_app":
    case "no_reply":
      return "devices.charm.open";
    default:
      return "devices.charm.failed";
  }
}
type Change = { code: string; name: string; language: string } | { id: string; action: "ring" | "remove" };
export function useCharms(orgId: string, enabled = true) {
  const { devices } = useApi();
  const qc = useQueryClient();
  const queryKey = ["charms", orgId];
  const list = useQuery({
    queryKey,
    queryFn: () => devices.charms(orgId),
    enabled,
    retry: false,
    refetchInterval: 15000,
    meta: { quiet: true },
  });
  const change = useMutation({
    mutationFn: (input: Change) =>
      "code" in input ? devices.pairCharm(orgId, input) : devices.controlCharm(orgId, input.id, input.action),
    onSuccess: (out) => qc.setQueryData(queryKey, out),
    onSettled: () => void qc.invalidateQueries({ queryKey }),
    meta: { silent: true },
  });
  return { all: list.data?.charms ?? [], change, error: change.error ?? list.error, refresh: list.refetch };
}
