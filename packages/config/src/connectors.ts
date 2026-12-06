import type { Config } from "./schema";

/* The outside apps this deployment has configured, read from the config in the shapes their callers use. */

type OAuthApp = { clientId: string; clientSecret: string; configId?: string };

/** An app only when both halves are set. */
const both = (clientId?: string, clientSecret?: string): OAuthApp | undefined =>
  clientId && clientSecret ? { clientId, clientSecret } : undefined;

/** The OAuth app of each connector this deployment configured, by connector id. */
export function connectorOAuthApps(config: Config): Record<string, OAuthApp | undefined> {
  const metaAds = both(config.CONNECTOR_META_ADS_APP_ID, config.CONNECTOR_META_ADS_APP_SECRET);
  return {
    github: both(config.CONNECTOR_GITHUB_CLIENT_ID, config.CONNECTOR_GITHUB_CLIENT_SECRET),
    sentry: both(config.CONNECTOR_SENTRY_CLIENT_ID, config.CONNECTOR_SENTRY_CLIENT_SECRET),
    linear: both(config.CONNECTOR_LINEAR_CLIENT_ID, config.CONNECTOR_LINEAR_CLIENT_SECRET),
    gitlab: both(config.CONNECTOR_GITLAB_CLIENT_ID, config.CONNECTOR_GITLAB_CLIENT_SECRET),
    bitbucket: both(config.CONNECTOR_BITBUCKET_CLIENT_ID, config.CONNECTOR_BITBUCKET_CLIENT_SECRET),
    x: both(config.CONNECTOR_X_CLIENT_ID, config.CONNECTOR_X_CLIENT_SECRET),
    threads: both(config.CONNECTOR_THREADS_APP_ID, config.CONNECTOR_THREADS_APP_SECRET),
    tiktok: both(config.CONNECTOR_TIKTOK_CLIENT_KEY, config.CONNECTOR_TIKTOK_CLIENT_SECRET),
    // Meta Ads signs in only through its Login for Business configuration.
    "meta-ads":
      config.CONNECTOR_META_ADS_CONFIG_ID && metaAds
        ? { ...metaAds, configId: config.CONNECTOR_META_ADS_CONFIG_ID }
        : undefined,
  };
}

/** `COMPOSIO_AUTH_CONFIGS` by toolkit (`{ googledrive: "ac_…" }`): this server's own auth configs for connectors. */
export function composioAuthConfigs(config: Pick<Config, "COMPOSIO_AUTH_CONFIGS">): Record<string, string> {
  const pairs: [string, string][] = [];
  for (const entry of (config.COMPOSIO_AUTH_CONFIGS ?? "").split(",")) {
    const parts = entry.split("=").map((part) => part.trim());
    if (parts.length !== 2) continue;
    const [toolkit, authConfig] = parts as [string, string];
    if (toolkit && authConfig) pairs.push([toolkit, authConfig]);
  }
  // Built from pairs, so a toolkit named like an object's own fields stays a plain key.
  return Object.fromEntries(pairs);
}

/** `MCP_CALLER_IDENTITY` by host: the secret each listed MCP server checks a caller's statement with. */
export function mcpCallerIdentity(config: Pick<Config, "MCP_CALLER_IDENTITY">): Map<string, string> {
  const secrets = new Map<string, string>();
  for (const entry of (config.MCP_CALLER_IDENTITY ?? "").split(",")) {
    if (!entry) continue;
    // A secret may itself hold `=` (base64 padding), so the host ends at the first one.
    const cut = entry.indexOf("=");
    secrets.set(entry.slice(0, cut), entry.slice(cut + 1));
  }
  return secrets;
}

/** The GitHub App agents work as (git and pull requests, ADR 0033), or null without its id and private key. */
export function githubAppConfig(config: Config) {
  const { GITHUB_APP_ID: appId, GITHUB_APP_PRIVATE_KEY: privateKey } = config;
  if (!appId || !privateKey) return null;
  return {
    appId,
    privateKey,
    slug: config.GITHUB_APP_SLUG,
    clientId: config.GITHUB_APP_CLIENT_ID,
    clientSecret: config.GITHUB_APP_CLIENT_SECRET,
    webhookSecret: config.GITHUB_APP_WEBHOOK_SECRET,
  };
}
