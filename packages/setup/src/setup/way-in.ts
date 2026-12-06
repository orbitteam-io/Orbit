/**
 * How people reach the instance (Tailscale, a public domain, this machine, or the person's own proxy), as recorded in
 * .env through COMPOSE_PROFILES, DOMAIN and PUBLIC_URL; and the secrets and limits a first run adds.
 */
import { randomBytes } from "node:crypto";
import type { Network } from "./basics";
import { envList, envValue, isLocalUrl, upsertEnv } from "./env-file";

/** The Compose profile that serves the way in: Tailscale's sidecar, Caddy for a public domain, or none. */
export type Profile = "tailscale" | "https" | null;

const WAY_IN_PROFILES = ["tailscale", "https"] as const;
/** The container each profile starts. */
const PROFILE_SERVICE = { tailscale: "tailscale", https: "caddy" } as const;

/** The way in a .env describes; null when it describes none yet. */
export function networkOf(content: string | null): Network | null {
  const profiles = envList(content, "COMPOSE_PROFILES");
  if (profiles.includes("tailscale")) return "tailscale";
  if (profiles.includes("https") || envValue(content, "DOMAIN")) return "domain";
  const url = envValue(content, "PUBLIC_URL");
  if (!url) return null;
  return isLocalUrl(url) ? "local" : "proxy";
}

/**
 * The .env lines and profile for a way in, decided before anything starts. PUBLIC_URL is only included when it
 * changes. Tailscale's address is unknown until the device joins, so it is written later. A public domain is served
 * on localhost without Caddy until the owner's account exists, since the first sign-up owns the instance. A proxy
 * address of the person's own is left as it is.
 */
export function wayIn(
  content: string | null,
  network: Network,
  domain: string | null,
): { entries: Record<string, string>; profile: Profile } {
  const current = envValue(content, "PUBLIC_URL");
  const localhost = `http://localhost:${envValue(content, "HOST_PORT") || "3000"}`;
  const entries: Record<string, string> = {};

  if (network === "domain") {
    if (domain) entries.DOMAIN = domain;
    const live = current === `https://${domain}`;
    if (!live && current !== localhost) entries.PUBLIC_URL = localhost;
    return { entries, profile: live ? "https" : null };
  }

  // Clearing a leftover DOMAIN keeps the next run from switching back to the public domain.
  if (envValue(content, "DOMAIN")) entries.DOMAIN = "";
  if (network === "local" && !isLocalUrl(current)) entries.PUBLIC_URL = localhost;
  return { entries, profile: network === "tailscale" ? "tailscale" : null };
}

/**
 * `docker compose up` keeps running the services of a profile that was switched off, so moving to Tailscale would
 * leave Caddy serving the old domain. This is the command that removes them; null when no profile is dropped.
 */
export function stopCommand(content: string | null, profile: Profile): string[] | null {
  const enabled = envList(content, "COMPOSE_PROFILES");
  const dropped = WAY_IN_PROFILES.filter((name) => name !== profile && enabled.includes(name));
  if (dropped.length === 0) return null;
  const args = ["compose"];
  for (const name of dropped) args.push("--profile", name);
  args.push("rm", "-sf");
  for (const name of dropped) args.push(PROFILE_SERVICE[name]);
  return args;
}

/** Sets the one way-in profile in COMPOSE_PROFILES, leaving other profiles alone; unchanged content if already so. */
export function withNetworkProfile(content: string, profile: Profile): string {
  const current = envList(content, "COMPOSE_PROFILES");
  const next = current.filter((name) => name !== "tailscale" && name !== "https");
  if (profile) next.push(profile);
  const value = next.join(",");
  return value === current.join(",") ? content : upsertEnv(content, { COMPOSE_PROFILES: value });
}

/** The two secrets the compose file needs, generated only when .env lacks them. */
export function secretEntries(content: string | null): Record<string, string> {
  const entries: Record<string, string> = {};
  if (!envValue(content, "ORBIT_SECRET")) entries.ORBIT_SECRET = randomBytes(48).toString("base64");
  // Hex only, because the compose file places it inside the database URL.
  if (!envValue(content, "POSTGRES_PASSWORD")) entries.POSTGRES_PASSWORD = randomBytes(24).toString("hex");
  return entries;
}

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;
/** The app container's memory limit in docker-compose.yml when ORBIT_MEMORY is not set. */
const DEFAULT_APP_LIMIT = 8 * GIB;

/**
 * On a machine smaller than Compose's default limit, that limit can never trigger, and the kernel's OOM killer would
 * pick a victim among all processes rather than Docker restarting just the app. So the app gets three quarters of
 * the memory (never under 1 GiB), leaving the rest to Postgres and the system. Nothing when .env already sets it or
 * the machine has comfortable room for the default.
 */
export function memoryEntries(content: string | null, memory: number): Record<string, string> {
  if (envValue(content, "ORBIT_MEMORY")) return {};
  if (memory >= DEFAULT_APP_LIMIT * 1.25) return {};
  const mebibytes = Math.max(1024, Math.floor((memory * 0.75) / MIB));
  return { ORBIT_MEMORY: `${mebibytes}m` };
}
