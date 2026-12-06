/**
 * Checks for the values a person types or passes as a flag. Each returns null for a good value, or the reason it was
 * refused as a lowercase clause (the options prefix it with `--flag: `; `sentence` capitalises it for a prompt).
 */
import type { Network } from "./basics";

function asUrl(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** True when `text` parses as a URL with a host and one of the given schemes. */
function urlWith(text: string, schemes: string[]): boolean {
  const url = asUrl(text);
  return url !== null && schemes.includes(url.protocol) && url.hostname !== "";
}

const TAILSCALE_KEY = /^tskey-(auth|client)-[A-Za-z0-9-]{8,}(\?[A-Za-z0-9=&]+)?$/;

export function tailscaleKeyProblem(key: string): string | null {
  if (key.startsWith("tskey-api-")) {
    return "that's an API access token. Paste an auth key (tskey-auth-…) or an OAuth client secret (tskey-client-…).";
  }
  return TAILSCALE_KEY.test(key)
    ? null
    : "that isn't a Tailscale auth key: one starts with tskey-auth- (or tskey-client- for an OAuth client secret) and has no spaces.";
}

export function tagProblem(tag: string): string | null {
  return /^tag:[A-Za-z0-9][A-Za-z0-9-]*$/.test(tag) ? null : "a tag looks like tag:orbit.";
}

export function hostnameProblem(name: string): string | null {
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name)
    ? null
    : "a device name has lowercase letters, digits and dashes, like Orbit.";
}

/** Accepts a pasted address as well as a bare name: `https://Chat.Example.com/x` becomes `chat.example.com`. */
export function normalizeDomain(input: string): string {
  let name = input.trim().toLowerCase();
  name = name.replace(/^https?:\/\//, "");
  const cut = name.search(/[/?#]/);
  return cut === -1 ? name : name.slice(0, cut);
}

const DOMAIN_NAME = /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/;

export function domainProblem(domain: string): string | null {
  if (domain.endsWith(".ts.net")) return "a ts.net name comes from Tailscale: choose Tailscale instead.";
  return DOMAIN_NAME.test(domain) ? null : "that isn't a domain name like chat.example.com.";
}

export function smtpUrlProblem(url: string): string | null {
  return urlWith(url, ["smtp:", "smtps:"])
    ? null
    : "that isn't an SMTP URL like smtps://user:password@smtp.example.com:465 (percent-encode special characters in the user and password).";
}

export function httpUrlProblem(url: string): string | null {
  return urlWith(url, ["https:", "http:"]) ? null : "that isn't an address like https://api.resend.com.";
}

/** The display name on every email; the server's default sender uses the same one (`SENDER_NAME` in email.ts). */
const SENDER_NAME = "Orbit";

/** The default sender for a domain, written the way the server writes its own. */
export function senderAt(domain: string): string {
  return `${SENDER_NAME} <ping@${domain}>`;
}

/** A sender is suggested only for a public domain: a mail provider can verify it, unlike a ts.net name or localhost. */
export function senderFor(network: Network, domain: string | null): string | undefined {
  if (network !== "domain" || !domain) return undefined;
  return senderAt(domain);
}

/** `EMAIL_FROM` is either `address@host.tld` or `Name <address@host.tld>`. */
export function emailFromProblem(from: string): string | null {
  return /^(?:[^<>]+<)?[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>?$/.test(from)
    ? null
    : `that isn't a sender like "${senderAt("example.com")}".`;
}
