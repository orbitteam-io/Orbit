import { type Config, connectorOAuthApps } from "@cyryx-orbit/config";
import { liveOAuthApps, type ServerApps } from "@cyryx-orbit/engine";

/**
 * This server's own apps at the services people sign in to, as every connector dependency reads them (`oauthApps`):
 * the environment's, else what the owner saved in Settings, alive (ADR 0271), so a route built at boot offers a
 * connector the moment its app is saved.
 */
export const oauthAppsOf = (deps: { config: Config; extras?: { serverApps?: ServerApps } }) =>
  liveOAuthApps(connectorOAuthApps(deps.config), deps.extras?.serverApps);
