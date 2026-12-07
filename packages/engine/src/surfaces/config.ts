/**
 * The outside chat surface this server bridges to (ADR 0187), set once at boot from `SURFACE_*`.
 * Process-wide like the operator events switch: null means the bridge is off and nothing about it shows.
 */

/** Versioned because the service that calls it deploys apart from this server. */
export const SURFACE_PREFIX = "/api/surface/v1";

export interface SurfaceConfig {
  /** The lower-cased name: what rows and `meta.via` store. */
  id: string;
  name: string;
  /** Holds `{text}` once. */
  openUrl: string;
  /** Lower-cased emails that may link while the operator tries it; null: everyone. */
  only: string[] | null;
}

let current: SurfaceConfig | null = null;

export function setSurface(config: SurfaceConfig | null): void {
  current = config;
}

export function surfaceOn(): SurfaceConfig | null {
  return current;
}

export function surfaceAllowed(email: string): boolean {
  if (!current) return false;
  return current.only === null || current.only.includes(email.toLowerCase());
}

/** The surface from the server's config, or null without its token. */
export function surfaceFromConfig(config: {
  SURFACE_BRIDGE_TOKEN?: string;
  SURFACE_NAME?: string;
  SURFACE_OPEN_URL?: string;
  SURFACE_ONLY?: string[];
}): SurfaceConfig | null {
  if (!config.SURFACE_BRIDGE_TOKEN || !config.SURFACE_NAME || !config.SURFACE_OPEN_URL) return null;
  return {
    id: config.SURFACE_NAME.toLowerCase(),
    name: config.SURFACE_NAME,
    openUrl: config.SURFACE_OPEN_URL,
    only: config.SURFACE_ONLY?.length ? config.SURFACE_ONLY : null,
  };
}

/**
 * WhatsApp's own agent chats (ADR 0281): a surface the server carries itself, each person with the key of the agent
 * they made in WhatsApp. Rows and `meta.via` store its id. Off unless `WHATSAPP_AGENTS=on`.
 */
export const WHATSAPP_SURFACE = { id: "whatsapp", name: "WhatsApp" } as const;

let whatsapp = false;

export function setWhatsAppAgents(on: boolean): void {
  whatsapp = on;
}

export function whatsappOn(): boolean {
  return whatsapp;
}

/**
 * A surface by its stored id: the bridge's (ADR 0187) or WhatsApp's (ADR 0281), while it is on. The bridge wins a
 * clash of names, since its links were there first.
 */
export function surfaceNamed(id: string | null | undefined): { id: string; name: string } | null {
  if (!id) return null;
  if (current && current.id === id) return { id: current.id, name: current.name };
  if (whatsapp && id === WHATSAPP_SURFACE.id) return WHATSAPP_SURFACE;
  return null;
}

/** Whether any surface is on: the bridge or WhatsApp. */
export function anySurfaceOn(): boolean {
  return current !== null || whatsapp;
}

/** Whether `email` may use surface `id`: the bridge's tryout list, or everyone on WhatsApp. */
export function surfaceAllowedFor(id: string, email: string): boolean {
  if (current && current.id === id) return surfaceAllowed(email);
  return whatsapp && id === WHATSAPP_SURFACE.id;
}
