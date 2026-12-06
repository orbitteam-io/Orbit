import { createECDH } from "node:crypto";
import type { Config } from "../schema";

/*
 * Rules between variables, which no single declaration can say. Each returns the problem it finds, or nothing; the
 * first problem in this order is the one reported.
 */

type Rule = (config: Config) => string | undefined;

/** Two settings meant as a pair: one alone is a mistake. */
const pair = (a: unknown, b: unknown) => Boolean(a) !== Boolean(b);

/** Whether this base64url VAPID public key (an uncompressed P-256 point) is the public half of private key `d`. */
function samePushKeys(publicKey: string, privateKey: string): boolean {
  const bytes = (key: string) => Buffer.from(key.replace(/=+$/, ""), "base64url");
  try {
    const curve = createECDH("prime256v1");
    curve.setPrivateKey(bytes(privateKey));
    return curve.getPublicKey().equals(bytes(publicKey));
  } catch {
    return false;
  }
}

/** The secret that seals the link to the referral service (ADR 0192): its own, else the billing link's. */
export const referralsLinkSecret = (config: Pick<Config, "REFERRALS_LINK_SECRET" | "BILLING_LINK_SECRET">) =>
  config.REFERRALS_LINK_SECRET ?? config.BILLING_LINK_SECRET;

const OPERATOR_TOKENS = ["OPERATOR_API_TOKEN", "OPERATOR_API_READ_TOKEN", "OPERATOR_API_REVEAL_TOKEN"] as const;

/** `token` set and equal to one of `others`: the message naming the first such one. */
function sharesValue(
  config: Config,
  token: (typeof OPERATOR_TOKENS)[number] | "SURFACE_BRIDGE_TOKEN",
  others: readonly (typeof OPERATOR_TOKENS)[number][],
) {
  const value = config[token];
  const twin = value ? others.find((other) => config[other] === value) : undefined;
  return twin && `${token} must differ from ${twin}`;
}

export const CROSS_RULES: readonly Rule[] = [
  (c) =>
    c.HOST_COMPUTER_TOKEN && c.ALLOW_SIGNUP
      ? "HOST_COMPUTER_TOKEN can't be set with ALLOW_SIGNUP=true: this server's computer runs agents on the machine itself, so people join only by invitation"
      : undefined,
  // The provisioner reads its requests through the operator API alone: without it every workspace would wait forever.
  (c) =>
    c.MACHINE_PROVISIONING === "external" && !c.OPERATOR_API_TOKEN
      ? "MACHINE_PROVISIONING=external needs OPERATOR_API_TOKEN"
      : undefined,
  // Screened text leaves only through the operator API's review door: without it no one could read it.
  (c) => (c.SESSION_SCREENING && !c.OPERATOR_API_TOKEN ? "SESSION_SCREENING needs OPERATOR_API_TOKEN" : undefined),
  // The listener opens only with the full token: the read-only one alone would quietly open nothing.
  (c) =>
    c.OPERATOR_API_READ_TOKEN && !c.OPERATOR_API_TOKEN ? "OPERATOR_API_READ_TOKEN needs OPERATOR_API_TOKEN" : undefined,
  // A read-only token equal to the full one would hold every operator power.
  (c) => sharesValue(c, "OPERATOR_API_READ_TOKEN", ["OPERATOR_API_TOKEN"]),
  (c) =>
    c.OPERATOR_API_REVEAL_TOKEN && !c.OPERATOR_API_TOKEN
      ? "OPERATOR_API_REVEAL_TOKEN needs OPERATOR_API_TOKEN"
      : undefined,
  // A token meant for one door, equal to another, would open both.
  (c) => sharesValue(c, "OPERATOR_API_REVEAL_TOKEN", ["OPERATOR_API_TOKEN", "OPERATOR_API_READ_TOKEN"]),
  (c) =>
    c.SURFACE_BRIDGE_TOKEN && !(c.SURFACE_NAME && c.SURFACE_OPEN_URL)
      ? "SURFACE_BRIDGE_TOKEN needs SURFACE_NAME and SURFACE_OPEN_URL"
      : undefined,
  (c) =>
    !c.SURFACE_BRIDGE_TOKEN && (c.SURFACE_NAME || c.SURFACE_OPEN_URL || c.SURFACE_ONLY)
      ? "SURFACE_NAME, SURFACE_OPEN_URL and SURFACE_ONLY need SURFACE_BRIDGE_TOKEN"
      : undefined,
  // The bridge and each operator door must each open only their own.
  (c) => sharesValue(c, "SURFACE_BRIDGE_TOKEN", OPERATOR_TOKENS),
  (c) =>
    c.MACHINE_PROVISIONING === "external" && c.HOST_COMPUTER_TOKEN
      ? "HOST_COMPUTER_TOKEN can't be set with MACHINE_PROVISIONING=external: every workspace gets its own computer, and no other computer joins it"
      : undefined,
  (c) =>
    pair(c.BILLING_URL, c.BILLING_LINK_SECRET)
      ? "BILLING_URL and BILLING_LINK_SECRET go together: set both or neither"
      : undefined,
  // With no secret, no link to the referral service could be sealed.
  (c) =>
    c.REFERRALS_URL && !referralsLinkSecret(c)
      ? "REFERRALS_URL needs REFERRALS_LINK_SECRET (or BILLING_LINK_SECRET), which signs the link to the referral service"
      : undefined,
  // Only the billing service lifts that hold, through the operator API: without both a new workspace would wait forever.
  (c) =>
    c.BILLING_HOLD_NEW_WORKSPACES && !(c.BILLING_URL && c.OPERATOR_API_TOKEN)
      ? "BILLING_HOLD_NEW_WORKSPACES=true needs BILLING_URL, BILLING_LINK_SECRET and OPERATOR_API_TOKEN"
      : undefined,
  // With no slot left for them, no agent run would ever start.
  (c) =>
    c.OUTBOX_QUICK_SLOTS >= c.OUTBOX_MAX_IN_FLIGHT
      ? "OUTBOX_QUICK_SLOTS must be below OUTBOX_MAX_IN_FLIGHT: agents' runs need the slots left"
      : undefined,
  (c) =>
    c.OUTBOX_MAX_IN_FLIGHT_CEILING !== undefined && c.OUTBOX_MAX_IN_FLIGHT_CEILING < c.OUTBOX_MAX_IN_FLIGHT
      ? "OUTBOX_MAX_IN_FLIGHT_CEILING can't be below OUTBOX_MAX_IN_FLIGHT, where the job slots start"
      : undefined,
  // A worker shares the database with the server, and the built-in one serves a single process.
  (c) =>
    c.SERVER_ROLE === "worker" && c.DATABASE_URL.startsWith("pglite:")
      ? "SERVER_ROLE=worker needs a PostgreSQL DATABASE_URL: the built-in database serves one process"
      : undefined,
  // Half a pair means the bot check was meant to run: it never goes quietly off.
  (c) =>
    pair(c.TURNSTILE_SITE_KEY, c.TURNSTILE_SECRET_KEY)
      ? "TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY go together: set both, or neither"
      : undefined,
  // A key pair or nothing (ADR 0071): half a pair signs nothing.
  (c) =>
    pair(c.WEB_PUSH_VAPID_PUBLIC_KEY, c.WEB_PUSH_VAPID_PRIVATE_KEY)
      ? "WEB_PUSH_VAPID_PUBLIC_KEY and WEB_PUSH_VAPID_PRIVATE_KEY go together: set both or neither"
      : undefined,
  // Halves of two different pairs would have every push refused, with nothing at boot to say why.
  (c) =>
    c.WEB_PUSH_VAPID_PUBLIC_KEY &&
    c.WEB_PUSH_VAPID_PRIVATE_KEY &&
    !samePushKeys(c.WEB_PUSH_VAPID_PUBLIC_KEY, c.WEB_PUSH_VAPID_PRIVATE_KEY)
      ? "WEB_PUSH_VAPID_PUBLIC_KEY isn't the public half of WEB_PUSH_VAPID_PRIVATE_KEY"
      : undefined,
];
