import { z } from "zod";
import { parsePemKey } from "../pem";
import { HOST_SECRET_PAIRS, optionalText, parsedBy, wholeNumber } from "./kinds";

/* The server's own apps at outside services, through which workspaces connect them for their agents. */

const CALLBACK = "`{PUBLIC_URL}/api/app/connectors/oauth/callback`";

/** An app's public id, which turns its connector on together with `secretVar`. */
const appId = (description: string) => ({ schema: optionalText(), description, section: "Connectors" }) as const;
/** An app's secret. */
const appSecret = (description: string) =>
  ({ schema: optionalText(), description, section: "Connectors", secret: true }) as const;

/** The usual words for an OAuth app that agents connect a service through, with an API key as the other way in. */
const oauthApp = (what: string, service: string, secretVar: string) =>
  appId(
    `The client id of ${what}, for connecting ${service} for agents (not for signing in), together with \`${secretVar}\`. Its redirect URI is ${CALLBACK}. Without it, ${service} still connects with an API key.`,
  );

export const connectorVars = {
  CONNECTOR_GITHUB_CLIENT_ID: oauthApp("the GitHub OAuth app", "GitHub", "CONNECTOR_GITHUB_CLIENT_SECRET"),
  CONNECTOR_GITHUB_CLIENT_SECRET: appSecret("The client secret of the GitHub OAuth app behind the GitHub connector."),
  GITHUB_APP_ID: appId(
    "The id of the GitHub App agents work as on GitHub (ADR 0156). With `GITHUB_APP_PRIVATE_KEY`, each GitHub call an agent makes (its tools, git pushes and fetches) uses a short-lived installation token for the repository wherever the workspace installed the app from Orbit, so pull requests, issues, comments and commits come from the app's bot; elsewhere the workspace's own GitHub connection is used. Every token asks only for what its tool needs. Permissions: read and write on the repository permissions agents use (SELF_HOSTING.md, GitHub as an app), metadata read, and on organizations members read and projects read and write. Without these variables the server's owner can create the app from Settings › Connectors (GitHub's manifest flow); when they are set, they win.",
  ),
  GITHUB_APP_PRIVATE_KEY: {
    schema: parsedBy(parsePemKey),
    description:
      "That GitHub App's private key: the PEM, the PEM with `\\n` for line breaks, or the PEM file in base64.",
    section: "Connectors",
    secret: true,
  },
  GITHUB_APP_SLUG: appId(
    "That GitHub App's name in its URL (`github.com/apps/{slug}`). Workspaces install it from the app, and only installations made that way are used.",
  ),
  GITHUB_APP_CLIENT_ID: appId(
    "That GitHub App's client id, with Request user authorization (OAuth) during installation turned on. Its callback URL is `{PUBLIC_URL}/api/app/github-app/callback`, used to confirm that the person installing can see the installation.",
  ),
  GITHUB_APP_CLIENT_SECRET: appSecret("That GitHub App's client secret."),
  GITHUB_APP_WEBHOOK_SECRET: appSecret(
    "That GitHub App's webhook secret, for `{PUBLIC_URL}/api/github-app/webhook` (uninstalls, suspensions, repository changes). Optional: without the webhook, opening the GitHub panel checks the installations with GitHub.",
  ),
  CONNECTOR_SENTRY_CLIENT_ID: oauthApp("the Sentry integration", "Sentry", "CONNECTOR_SENTRY_CLIENT_SECRET"),
  CONNECTOR_SENTRY_CLIENT_SECRET: appSecret("The client secret of the Sentry integration behind the Sentry connector."),
  CONNECTOR_LINEAR_CLIENT_ID: oauthApp("the Linear OAuth app", "Linear", "CONNECTOR_LINEAR_CLIENT_SECRET"),
  CONNECTOR_LINEAR_CLIENT_SECRET: appSecret("The client secret of the Linear OAuth app behind the Linear connector."),
  CONNECTOR_GITLAB_CLIENT_ID: appId(
    `The Application ID of this server's GitLab application (gitlab.com › Preferences › Applications, confidential, scopes \`api\` and \`write_repository\`), so people connect GitLab by signing in (ADR 0227), together with \`CONNECTOR_GITLAB_CLIENT_SECRET\`. Its redirect URI is ${CALLBACK}. Without it GitLab connects with an access token, which is always the way for a self-managed GitLab.`,
  ),
  CONNECTOR_GITLAB_CLIENT_SECRET: appSecret("The secret of the GitLab application behind the GitLab connector."),
  CONNECTOR_BITBUCKET_CLIENT_ID: appId(
    `The key of this server's Bitbucket OAuth consumer (a workspace's settings › OAuth consumers, with Account read, Repositories write and Pull requests write), so people connect Bitbucket by signing in (ADR 0227), together with \`CONNECTOR_BITBUCKET_CLIENT_SECRET\`. Its callback URL is ${CALLBACK}. Without it Bitbucket connects with an access token.`,
  ),
  CONNECTOR_BITBUCKET_CLIENT_SECRET: appSecret(
    "The secret of the Bitbucket OAuth consumer behind the Bitbucket connector.",
  ),
  CONNECTOR_X_CLIENT_ID: appId(
    `The OAuth 2.0 client id of this server's X app (console.x.com, of type Web App, Automated App or Bot, with Read and write), for the X connector (ADR 0170), together with \`CONNECTOR_X_CLIENT_SECRET\`. Its callback URL is ${CALLBACK}. Without it X isn't offered. Steps in docs/social-apps-checklist.md.`,
  ),
  CONNECTOR_X_CLIENT_SECRET: appSecret("The OAuth 2.0 client secret of this server's X app (not its API key)."),
  CONNECTOR_X_CALLS_PER_MONTH: {
    schema: wholeNumber(0, 0),
    description:
      "How many X calls one workspace may make in a calendar month (UTC), since X bills this server's app for every post written and read. Once it is reached the workspace's X tools stop until the month turns. 0: no limit.",
    section: "Connectors",
  },
  CONNECTOR_THREADS_APP_ID: appId(
    `The Threads app id of this server's Meta app with the Threads use case (its own id, not the main app's), for the Threads connector (ADR 0170), together with \`CONNECTOR_THREADS_APP_SECRET\`. Its redirect URI is ${CALLBACK}; the uninstall and deletion callbacks are \`{PUBLIC_URL}/api/webhooks/meta/deauthorize\` and \`/api/webhooks/meta/data-deletion\`. Without it Threads isn't offered. Steps in docs/social-apps-checklist.md.`,
  ),
  CONNECTOR_THREADS_APP_SECRET: appSecret("The Threads app secret of this server's Meta app."),
  CONNECTOR_META_ADS_APP_ID: appId(
    `The app id of this server's Meta business app (Marketing API), for the Meta Ads connector (ADR 0170), together with \`CONNECTOR_META_ADS_APP_SECRET\` and \`CONNECTOR_META_ADS_CONFIG_ID\`. Its valid OAuth redirect URI is ${CALLBACK}, with the same deauthorize and data deletion callbacks as Threads. Without them Meta Ads isn't offered.`,
  ),
  CONNECTOR_META_ADS_APP_SECRET: appSecret("The app secret of this server's Meta business app, for Meta Ads."),
  CONNECTOR_META_ADS_CONFIG_ID: appId(
    "The Configuration ID of the app's Facebook Login for Business setup (a system-user token that never expires, for ad accounts and Pages).",
  ),
  CONNECTOR_TIKTOK_CLIENT_KEY: appId(
    `The client key of this server's TikTok for Developers app (Login Kit for Web and the Content Posting API), for the TikTok connector (ADR 0170), together with \`CONNECTOR_TIKTOK_CLIENT_SECRET\`. Its redirect URI is ${CALLBACK}. Without it TikTok isn't offered.`,
  ),
  CONNECTOR_TIKTOK_CLIENT_SECRET: appSecret("The client secret of this server's TikTok app."),
  MCP_CALLER_IDENTITY: {
    schema: z
      .string()
      .regex(HOST_SECRET_PAIRS, {
        error:
          "must be host=secret pairs separated by commas, with no spaces: a lower-case host name, and a secret of at least 32 characters",
      })
      .refine((value) => {
        const hosts = value.split(",").map((pair) => pair.slice(0, pair.indexOf("=")));
        return new Set(hosts).size === hosts.length;
      }, "names a host more than once")
      .optional(),
    description:
      'Your own MCP servers that learn, in a way they can verify, who is calling them (ADR 0181), as `host=secret` pairs separated by commas. The host is that of a server connected by address in Settings › Connectors (lower case, without scheme, port or path); the secret, 32 characters or more, is one the server holds as well (`openssl rand -base64 48`). Each tool call an agent makes there carries a statement signed with the secret (a JWT, HS256) in `params._meta["com.cyryxlabs.orbit/caller"]`: this instance, the workspace, the agent, the run, the connection and the person the run works for, valid for 60 seconds. The server can then refuse calls from workspaces and agents it doesn\'t expect, even ones holding its key. Over https on the default port only; hosts not listed get nothing. Unset (default): no call carries it.',
    section: "Connectors",
    example: "tools.example.com=<output of openssl rand -base64 48>",
    secret: true,
  },
} as const;
