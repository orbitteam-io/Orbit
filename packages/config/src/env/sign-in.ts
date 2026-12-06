import { z } from "zod";
import { parsePemKey } from "../pem";
import { flag, optionalText, optionalUrl, parsedBy, splitList } from "./kinds";

/* Who may create an account, and every way to sign in. */

const sha256Hex = (of: string) =>
  z
    .string()
    .regex(/^[0-9a-f]{64}$/, `must be 64 hex characters (the SHA-256 of ${of})`)
    .optional();

export const signInVars = {
  ALLOW_SIGNUP: {
    schema: flag(false),
    description:
      "Keeps sign-up open to anyone. Off (default): the **first** account may sign up and owns the installation; after it people join by invitation, until the operator API opens sign-up, live and with no restart (ADR 0078). On a self-hosted server that the internet can reach, leave it off.",
    section: "Sign-in",
  },
  OWNER_CLAIM_SHA256: {
    schema: sha256Hex("the owner link's token"),
    description:
      "The SHA-256 (hex) of the token in an owner link, `<PUBLIC_URL>/owner#claim=<token>`. Until an account exists, only that link can create the first one, the installation's owner, and every other sign-up waits. Unset: whoever signs up first owns the installation.",
    section: "Sign-in",
  },
  OWNER_KEY_SHA256: {
    schema: sha256Hex("the owner key"),
    description:
      "The SHA-256 (hex) of the key kept by the Orbit desktop app when it runs this server on the same computer. Only that key can create the first account (the owner, without a password), and the app uses it to sign the owner back in whenever the session ends. The desktop app sets it.",
    section: "Sign-in",
  },
  TERMS_URL: {
    schema: optionalUrl(),
    description:
      "Your terms of service. The sign-in and sign-up screens link to them once `PRIVACY_URL` is set as well, and this server's /terms leads there. On Orbit Cloud (https://app.orbitteam.io) it defaults to its own /terms page.",
    section: "Sign-in",
    example: "https://example.com/terms",
  },
  PRIVACY_URL: {
    schema: optionalUrl(),
    description:
      "Your privacy policy, linked beside `TERMS_URL` on the sign-in and sign-up screens; this server's /privacy leads there. On Orbit Cloud (https://app.orbitteam.io) it defaults to its own /privacy page.",
    section: "Sign-in",
    example: "https://example.com/privacy",
  },
  TRUSTED_PROXIES: {
    schema: splitList(),
    description:
      "IP addresses or CIDR ranges of public proxies in front of Orbit (a load balancer, Cloudflare…), separated by commas. Rate limits take the client's address from X-Forwarded-For only on connections from loopback, a private network or one of these; for any other connection its own address counts. CF-Connecting-IP is never read. Leave it empty behind the bundled Caddy or Tailscale, behind a proxy on the same machine or private network, or with nothing in front.",
    section: "Sign-in",
    example: "10.0.0.0/8,172.16.0.0/12",
  },
  TURNSTILE_SITE_KEY: {
    schema: optionalText(),
    description:
      "For Orbit Cloud; unset by default. The site key of Cloudflare Turnstile. Together with `TURNSTILE_SECRET_KEY` it puts a bot check in front of the email lookup, sign-in, sign-up, password reset, the code to ask to join and the waiting lists. The widget's hostnames in Cloudflare include `PUBLIC_URL`'s host, plus `LANDING_URL`'s and its `www.` twin when that is set. Unset: no check, and no page loads anything from Cloudflare.",
    section: "Sign-in",
  },
  TURNSTILE_SECRET_KEY: {
    schema: optionalText(),
    description:
      "For Orbit Cloud; unset by default. The secret key of Cloudflare Turnstile, used to verify each answer with Cloudflare. A token is good only for the form that made it, on `PUBLIC_URL`'s host; one made on `LANDING_URL`'s host or its `www.` twin is good only for the waiting lists. Set both keys or neither. If Cloudflare rejects the secret, the server stops at boot.",
    section: "Sign-in",
    secret: true,
  },
  GOOGLE_CLIENT_ID: {
    schema: optionalText(),
    description:
      "Turns on “Sign in with Google”, together with `GOOGLE_CLIENT_SECRET`. Its redirect URI is `{PUBLIC_URL}/api/auth/callback/google`.",
    section: "Sign-in",
  },
  GOOGLE_CLIENT_SECRET: {
    schema: optionalText(),
    description: "The OAuth client secret for signing in with Google.",
    section: "Sign-in",
    secret: true,
  },
  GITHUB_CLIENT_ID: {
    schema: optionalText(),
    description:
      "Turns on “Sign in with GitHub”, together with `GITHUB_CLIENT_SECRET`. Its callback URL is `{PUBLIC_URL}/api/auth/callback/github`.",
    section: "Sign-in",
  },
  GITHUB_CLIENT_SECRET: {
    schema: optionalText(),
    description: "The OAuth client secret for signing in with GitHub.",
    section: "Sign-in",
    secret: true,
  },
  APPLE_CLIENT_ID: {
    schema: optionalText(),
    description:
      "The Services ID for “Sign in with Apple” (such as `com.cyryxlabs.orbit.signin`), turned on together with `APPLE_TEAM_ID`, `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY`. Its return URL is `{PUBLIC_URL}/api/auth/callback/apple`. People who hide their address behind Apple receive this server's email only after `EMAIL_FROM`'s domain is registered under Apple Developer › Sign in with Apple for Email Communication, with SPF and DKIM passing; until then they get no email at all, not even the code to delete their account.",
    section: "Sign-in",
  },
  APPLE_TEAM_ID: {
    schema: optionalText(),
    description:
      "The 10-character Apple Developer team id, for Sign in with Apple and, with `APPLE_APP_BUNDLE_ID`, for links that open the iOS app.",
    section: "Sign-in",
  },
  APPLE_KEY_ID: {
    schema: optionalText(),
    description: "The id of the Sign in with Apple private key.",
    section: "Sign-in",
  },
  APPLE_PRIVATE_KEY: {
    schema: parsedBy(parsePemKey),
    description:
      "The Sign in with Apple private key (.p8): the PEM, the PEM with `\\n` for line breaks, or the PEM file in base64. At boot the server signs Apple's client secret with it, which lasts 150 days, so restart at least that often.",
    section: "Sign-in",
    secret: true,
  },
  APPLE_APP_BUNDLE_ID: {
    schema: optionalText(),
    description:
      "The iOS app's bundle id (such as `com.cyryxlabs.orbit.app`), so it can sign in with Apple natively. With `APPLE_TEAM_ID` set too, links to pages the app has a screen for (conversations, messages, threads, agents, tasks, routines, approvals, the inbox, settings, invitations and password resets) open in the app, through `/.well-known/apple-app-site-association` (also served at `/apple-app-site-association`). Several builds go comma-separated (`com.cyryxlabs.orbit.app,com.cyryxlabs.orbit.app.preview`): all of them open links, the first signs in with Apple. The app must be built with this server's host among its Associated Domains (`EXPO_PUBLIC_API_URL`).",
    section: "Sign-in",
  },
  ANDROID_APP_PACKAGE: {
    schema: optionalText(),
    description:
      "The Android app's package (such as `com.cyryxlabs.orbit.app`). With `ANDROID_APP_CERT_SHA256` set too, links to pages the app has a screen for open in the app, as on iOS, through `/.well-known/assetlinks.json`. Several builds go comma-separated (`com.cyryxlabs.orbit.app,com.cyryxlabs.orbit.app.preview`). The app must be built with this server's host (`EXPO_PUBLIC_API_URL`).",
    section: "Sign-in",
  },
  ANDROID_APP_CERT_SHA256: {
    schema: optionalText(),
    description:
      "The SHA-256 fingerprints (`AA:BB:…`) of the certificates the Android app is signed with, separated by commas: Google Play's app signing key (Play Console › Test and release › App integrity › App signing) and, for builds installed outside Play, the upload key's.",
    section: "Sign-in",
  },
} as const;
