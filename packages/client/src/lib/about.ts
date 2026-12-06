import type { AuthConfig } from "../api/types";

/**
 * The About screen's links: who makes Orbit and the terms it is used under (ADR 0274). The same on every server:
 * there is no setting that hides them.
 */
export const LICENSE_URL = "https://orbitteam.io/terms/";

/** Mirror of `SOURCE_URL`'s default (packages/config/src/schema.ts): kept for older apps, no longer shown (ADR 0274). */
export const PUBLIC_SOURCE_URL = "https://github.com/CyryxLabs/Orbit";

/**
 * A self-hosted server: never Orbit Cloud, nor before the server's config arrives, so the Cloud never shows
 * what is only for self-hosting for a moment.
 */
export const selfHosted = (server: AuthConfig | undefined) => server !== undefined && server.cloud !== true;

/**
 * Whether the About screen shows: on every self-hosted server, for everyone; never on Orbit Cloud, which is
 * Orbit itself.
 */
export const showsAbout = selfHosted;
