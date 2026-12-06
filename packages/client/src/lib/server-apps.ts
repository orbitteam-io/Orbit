/**
 * Where the owner of a server makes its own app at each service people sign in to (ADR 0271): the vendor's page for
 * it, what the vendor calls the two values it gives, and which guide line fits. GitHub's form takes the name, the
 * site and the callback in its address, so it opens filled in.
 */
export interface ServerAppGuide {
  /** The service's name, as its brand writes it. */
  name: string;
  /** The page where the app is made. */
  url: (at: { publicUrl: string; redirectUri: string }) => string;
  /** What the vendor's own page calls the two values, in its words (they are its terms, the same in every language). */
  idLabel: "Client ID" | "Client key" | "App ID" | "API key";
  secretLabel: "Client secret" | "App secret" | "Webhook secret";
  /** The guide line under "Create an app": its own, or the general one. */
  hint: "x" | "tiktok" | "threads" | "metaAds" | "github" | "composio" | "other";
  /** Meta Ads: it also takes its Login for Business configuration. */
  configId?: true;
  /**
   * Composio (ADR 0271 addendum): its first value is itself a secret (the project's API key), the second may stay
   * empty, and the address it is given is this server's webhook, not a sign-in's callback.
   */
  keyed?: true;
}

const fixed = (url: string) => () => url;

export const SERVER_APP_GUIDES: Record<string, ServerAppGuide> = {
  x: { name: "X", url: fixed("https://console.x.com"), idLabel: "Client ID", secretLabel: "Client secret", hint: "x" },
  tiktok: {
    name: "TikTok",
    url: fixed("https://developers.tiktok.com/apps"),
    idLabel: "Client key",
    secretLabel: "Client secret",
    hint: "tiktok",
  },
  threads: {
    name: "Threads",
    url: fixed("https://developers.facebook.com/apps"),
    idLabel: "App ID",
    secretLabel: "App secret",
    hint: "threads",
  },
  "meta-ads": {
    name: "Meta Ads",
    url: fixed("https://developers.facebook.com/apps"),
    idLabel: "App ID",
    secretLabel: "App secret",
    hint: "metaAds",
    configId: true,
  },
  github: {
    name: "GitHub",
    url: ({ publicUrl, redirectUri }) => {
      const form = new URLSearchParams({
        "oauth_application[name]": "Orbit",
        "oauth_application[url]": publicUrl,
        "oauth_application[callback_url]": redirectUri,
      });
      return `https://github.com/settings/applications/new?${form}`;
    },
    idLabel: "Client ID",
    secretLabel: "Client secret",
    hint: "github",
  },
  gitlab: {
    name: "GitLab",
    url: fixed("https://gitlab.com/-/user_settings/applications"),
    idLabel: "Client ID",
    secretLabel: "Client secret",
    hint: "other",
  },
  bitbucket: {
    name: "Bitbucket",
    url: fixed("https://bitbucket.org/account/workspaces/"),
    idLabel: "Client ID",
    secretLabel: "Client secret",
    hint: "other",
  },
  linear: {
    name: "Linear",
    url: fixed("https://linear.app/settings/api/applications/new"),
    idLabel: "Client ID",
    secretLabel: "Client secret",
    hint: "other",
  },
  sentry: {
    name: "Sentry",
    url: fixed("https://sentry.io/settings/account/api/applications/"),
    idLabel: "Client ID",
    secretLabel: "Client secret",
    hint: "other",
  },
  composio: {
    name: "Composio",
    url: fixed("https://platform.composio.dev"),
    idLabel: "API key",
    secretLabel: "Webhook secret",
    hint: "composio",
    keyed: true,
  },
};

/** The address a service is given in step 2: the sign-in's callback, or Composio's webhook on this server. */
export const serverAppAddress = (guide: ServerAppGuide, redirectUri: string) =>
  guide.keyed ? `${publicUrlOf(redirectUri)}/api/webhooks/composio` : redirectUri;

/** The server's own address, which the redirect URI starts with. */
export const publicUrlOf = (redirectUri: string) => {
  try {
    return new URL(redirectUri).origin;
  } catch {
    return redirectUri;
  }
};

/** Save is on once both values are typed (and Meta Ads' configuration). */
export function serverAppReady(
  guide: ServerAppGuide,
  draft: { clientId: string; clientSecret: string; configId: string },
) {
  return Boolean(
    draft.clientId.trim() && (guide.keyed || draft.clientSecret.trim()) && (!guide.configId || draft.configId.trim()),
  );
}
