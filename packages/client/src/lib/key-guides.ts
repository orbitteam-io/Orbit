/**
 * Where a person makes the key a connector asks for: the vendor's own page for it, opened signed in, so nobody has to
 * know where a service keeps its tokens. `prefilled` is a page that takes the key's name and permissions in its
 * address, so the person only presses the vendor's button and copies what it gives.
 *
 * Only pages checked to exist are listed; a connector without one keeps the plain field.
 */
export interface KeyGuide {
  url: string;
  prefilled: boolean;
  /** A bot's token rather than a key (Telegram): the button names who gives it. */
  bot?: string;
}

/** What GitHub's classic token needs for the connector's tools: the scopes its sign-in asks for. */
const GITHUB_SCOPES = "repo,read:org,workflow,project";

const PAGES: Record<string, KeyGuide> = {
  github: {
    url: `https://github.com/settings/tokens/new?description=Orbit&scopes=${encodeURIComponent(GITHUB_SCOPES)}`,
    prefilled: true,
  },
  gitlab: {
    url: "https://gitlab.com/-/user_settings/personal_access_tokens?name=Orbit&scopes=api,write_repository",
    prefilled: true,
  },
  bitbucket: { url: "https://id.atlassian.com/manage-profile/security/api-tokens", prefilled: false },
  sentry: { url: "https://sentry.io/settings/account/api/auth-tokens/new-token/", prefilled: false },
  linear: { url: "https://linear.app/settings/account/security", prefilled: false },
  telegram: { url: "https://t.me/BotFather", prefilled: false, bot: "BotFather" },
  stripe: { url: "https://dashboard.stripe.com/apikeys", prefilled: false },
  supabase: { url: "https://supabase.com/dashboard/account/tokens", prefilled: false },
  "supabase-readonly": { url: "https://supabase.com/dashboard/account/tokens", prefilled: false },
  resend: { url: "https://resend.com/api-keys", prefilled: false },
  vercel: { url: "https://vercel.com/account/settings/tokens", prefilled: false },
  neon: { url: "https://console.neon.tech/app/settings/api-keys", prefilled: false },
  "cloudflare-bindings": { url: "https://dash.cloudflare.com/profile/api-tokens", prefilled: false },
  "cloudflare-observability": { url: "https://dash.cloudflare.com/profile/api-tokens", prefilled: false },
};

/**
 * The page for a connector's key, else null. A GitLab at an address of one's own gets that address's page; any other
 * address a person typed gets none, since only the vendor's own site is known.
 */
export function keyGuide(connectorId: string | null | undefined, address?: string): KeyGuide | null {
  const page = connectorId ? PAGES[connectorId] : undefined;
  if (!page) return null;
  const typed = address?.trim();
  if (!typed) return page;
  if (connectorId !== "gitlab") return null;
  try {
    const own = new URL(typed);
    if (own.protocol !== "https:") return null;
    const at = new URL(page.url);
    return { ...page, url: `${own.origin}${at.pathname}${at.search}` };
  } catch {
    return null;
  }
}
