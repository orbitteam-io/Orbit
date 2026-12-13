import type { Config } from "@cyryx-orbit/config";

export const pilotSurfaces = ["lens", "dining", "team", "meetings", "growth", "reports"] as const;
type PilotFeature = (typeof pilotSurfaces)[number] | "dining-write" | "send" | "ingest";

export function pilotEnabled(config: Pick<Config, "ORBIT_PILOT_FEATURES">, key: PilotFeature) {
  return config.ORBIT_PILOT_FEATURES?.includes(key) ?? false;
}
export function enabledSurfaces(config: Config) {
  return pilotSurfaces.filter((key) => pilotEnabled(config, key));
}
