import type { Config } from "@cyryx-orbit/config";

export const pilotSurfaces = [
  "desk",
  "lens",
  "dining",
  "team",
  "meetings",
  "growth",
  "reports",
  "commerce",
  "governance",
] as const;
type PilotFeature = (typeof pilotSurfaces)[number] | "dining-write" | "send" | "ingest" | "scim" | "monitor";

export function pilotEnabled(config: Pick<Config, "ORBIT_PILOT_FEATURES">, key: PilotFeature) {
  return config.ORBIT_PILOT_FEATURES?.includes(key) ?? false;
}
export function enabledSurfaces(config: Config) {
  return pilotSurfaces.filter(
    (key) =>
      pilotEnabled(config, key) &&
      (key !== "desk" || (pilotEnabled(config, "team") && config.ORBIT_LOCAL_PROFILE !== "private")),
  );
}

/** Globally enabled features can be narrowed to a cohort. Never put this list in the public login config. */
export function pilotWorkspace(config: Pick<Config, "ORBIT_PILOT_WORKSPACES">, orgId: string): boolean {
  return config.ORBIT_PILOT_WORKSPACES?.includes(orgId.toLowerCase()) ?? true;
}
