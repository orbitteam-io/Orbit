/**
 * The fixed facts every part of the setup shares: where things are downloaded from, the defaults a run starts
 * with, and the shape a failed check is reported in.
 */

/** The one-line installer; install.sh at the repository's root names the same address. */
export const INSTALL_URL = "https://orbitteam.io/install";
/** Each build publishes its own compose file here. It tracks main, so it may be newer than the `:latest` image. */
export const COMPOSE_URL = `${INSTALL_URL}/docker-compose.yml`;
/** The install guide. Spelled out rather than imported: the published package carries no workspace code. */
export const GUIDE_URL = "https://orbitteam.io/docs/install-on-a-server";
export const ISSUES_URL = "https://github.com/CyryxLabs/Orbit/issues";
export const IMAGE = "ghcr.io/cyryxlabs/orbit:latest";
/** Inline `configs.content` (the Tailscale serve config) needs Compose 2.23.1 or later. */
export const MIN_COMPOSE = "2.23.1";
export const DEFAULT_HOSTNAME = "orbit";
export const DEFAULT_TAG = "tag:orbit";
export const DEFAULT_TIMEOUT_S = 300;
export const DEFAULT_EMAIL_API_URL = "https://api.millionsend.com";

/** Compose's own file names, most preferred first, so the setup edits the file Compose will actually load. */
export const COMPOSE_FILES = ["compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"] as const;

/** A real compose file has a top-level `services:` key; an HTML page or an error body does not. */
export function isComposeFile(text: string): boolean {
  return /^services:/m.test(text);
}

/** Pages of the Tailscale admin console that the instructions point to. */
export const TS = {
  signup: "https://login.tailscale.com/start",
  dns: "https://console.tailscale.com/admin/dns",
  keys: "https://console.tailscale.com/admin/settings/keys",
  machines: "https://console.tailscale.com/admin/machines",
  users: "https://console.tailscale.com/admin/users",
  policy: "https://console.tailscale.com/admin/acls",
  trust: "https://console.tailscale.com/admin/settings/trust-credentials",
  download: "https://tailscale.com/download",
} as const;

export const NETWORKS = ["tailscale", "domain", "local"] as const;
/** How people reach the instance. "proxy" is a PUBLIC_URL the person runs themselves (nginx, a tunnel), left alone. */
export type Network = (typeof NETWORKS)[number] | "proxy";

export const EMAIL_CHOICES = ["skip", "smtp", "api"] as const;
export type EmailChoice = (typeof EMAIL_CHOICES)[number];

export const YES_NO = ["yes", "no"] as const;
export type YesNo = (typeof YES_NO)[number];
export const ON_OFF = ["on", "off"] as const;
export type OnOff = (typeof ON_OFF)[number];

/** A failed check, worded so that whoever reads it (a person or an agent) knows what to do next. */
export interface Problem {
  check: string;
  error: string;
  fix: string;
}

/** Narrows a string to one of a fixed list of words. */
export function isOneOf<T extends string>(value: string, allowed: readonly T[]): value is T {
  return allowed.some((word) => word === value);
}

/** The operating system as Node names it (`process.platform`). */
export type Platform = "linux" | "darwin" | "win32" | string;
