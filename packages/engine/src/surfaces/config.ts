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
 * Direct messages to this server's own Instagram account (ADR 0282): a surface the server carries itself, linked
 * with a code like the bridge's. On only with its token, app secret, verify token and username.
 */
export const INSTAGRAM_SURFACE = { id: "instagram", name: "Instagram" } as const;

export interface InstagramSurface {
  /** The account's username, without @. */
  username: string;
  /** `https://ig.me/m/<username>?ref={text}`: opens the chat and hands the code over as the link's `ref`. */
  openUrl: string;
}

let instagram: InstagramSurface | null = null;

export function setInstagram(config: InstagramSurface | null): void {
  instagram = config;
}

export function instagramOn(): InstagramSurface | null {
  return instagram;
}

/** Instagram's settings from the server's config, or null unless all four are set. */
export function instagramFromConfig(config: {
  INSTAGRAM_ACCESS_TOKEN?: string;
  INSTAGRAM_APP_SECRET?: string;
  INSTAGRAM_VERIFY_TOKEN?: string;
  INSTAGRAM_USERNAME?: string;
}): InstagramSurface | null {
  const username = config.INSTAGRAM_USERNAME;
  if (!config.INSTAGRAM_ACCESS_TOKEN || !config.INSTAGRAM_APP_SECRET || !config.INSTAGRAM_VERIFY_TOKEN || !username) {
    return null;
  }
  return { username, openUrl: `https://ig.me/m/${encodeURIComponent(username)}?ref={text}` };
}

/**
 * A surface by its stored id: the bridge's (ADR 0187), WhatsApp's (ADR 0281) or Instagram's (ADR 0282), while it is
 * on. The bridge wins a clash of names, since its links were there first.
 */
export function surfaceNamed(id: string | null | undefined): { id: string; name: string } | null {
  if (!id) return null;
  if (current && current.id === id) return { id: current.id, name: current.name };
  if (whatsapp && id === WHATSAPP_SURFACE.id) return WHATSAPP_SURFACE;
  if (instagram && id === INSTAGRAM_SURFACE.id) return INSTAGRAM_SURFACE;
  return null;
}

/** Whether any surface is on: the bridge, WhatsApp or Instagram. */
export function anySurfaceOn(): boolean {
  return current !== null || whatsapp || instagram !== null;
}

/** Whether `email` may use surface `id`: the bridge's tryout list, or everyone on WhatsApp and Instagram. */
export function surfaceAllowedFor(id: string, email: string): boolean {
  if (current && current.id === id) return surfaceAllowed(email);
  if (instagram && id === INSTAGRAM_SURFACE.id) return true;
  return whatsapp && id === WHATSAPP_SURFACE.id;
}

/**
 * A surface whose links are made with a code typed on it (ADR 0187): the bridge's, or Instagram's when `id` names it.
 * Null when that one is off.
 */
export function codeSurface(id?: string | null): { id: string; name: string; openUrl: string } | null {
  if (id === INSTAGRAM_SURFACE.id) return instagram ? { ...INSTAGRAM_SURFACE, openUrl: instagram.openUrl } : null;
  if (id && id !== current?.id) return null;
  return current ? { id: current.id, name: current.name, openUrl: current.openUrl } : null;
}

/** The job that sends a delivery on a surface the server carries itself (WhatsApp's, Instagram's). */
export const SURFACE_PUSH_JOB = "surface.push";

/** Surfaces whose deliveries the server sends itself rather than a service pulling them. */
export const pushedSurface = (id: string) => id === WHATSAPP_SURFACE.id || id === INSTAGRAM_SURFACE.id;
