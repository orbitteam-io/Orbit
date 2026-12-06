/** Joining the tailnet: what a pasted key writes, and how Tailscale's status and logs are read. */
import { type Problem, TS } from "./basics";

/**
 * The .env lines for a pasted key. An OAuth client secret (`tskey-client-`) joins as a tagged, permanent, pre-approved
 * device, so it needs the tag in `--advertise-tags`; that tag has to be one the OAuth client was created with.
 */
export function tailscaleKeyEntries(key: string, tag: string, extraArgs: string | null): Record<string, string> {
  if (!key.startsWith("tskey-client-")) return { TS_AUTHKEY: key };
  const kept = (extraArgs ?? "").split(/\s+/).filter((arg) => arg !== "" && !arg.startsWith("--advertise-tags"));
  kept.push(`--advertise-tags=${tag}`);
  return {
    TS_AUTHKEY: key.includes("?") ? key : `${key}?ephemeral=false&preauthorized=true`,
    TS_EXTRA_ARGS: kept.join(" "),
  };
}

/**
 * Tailnet settings the person must change in the admin console. Their fixes never say "run the setup again": an
 * interactive run waits while the person clicks.
 */
export const PROBLEMS = {
  magicDns: {
    check: "tailscale.magicdns",
    error: "MagicDNS is off in your tailnet, so devices can't find this server by name.",
    fix: `Open ${TS.dns} and click "Enable MagicDNS".`,
  },
  https: {
    check: "tailscale.https",
    error: "HTTPS certificates are off in your tailnet.",
    fix: `Open ${TS.dns}, under "HTTPS Certificates" click "Enable HTTPS" and confirm.`,
  },
  key: {
    check: "tailscale.key",
    error: "Tailscale refused the auth key: it expired, was revoked, or was a one-off key that's already used.",
    fix: `Generate a new one at ${TS.keys} ("Generate auth key"), then run the setup again with it.`,
  },
  keyMissing: {
    check: "tailscale.key",
    error: "Tailscale needs an auth key to add this server to your tailnet.",
    fix: `Generate one at ${TS.keys} ("Generate auth key") and pass it: --tailscale-key tskey-auth-… (or ORBIT_SETUP_TAILSCALE_KEY).`,
  },
  approval: {
    check: "tailscale.approval",
    error: "This server is waiting for approval in your tailnet.",
    fix: `Open ${TS.machines}, find the server marked "Needs approval", and choose Approve in its … menu. A pre-approved auth key skips this.`,
  },
} satisfies Record<string, Problem>;

export function tagProblemFor(tag: string): Problem {
  return {
    check: "tailscale.tag",
    error: `Tailscale refused the tag ${tag} for this key.`,
    fix: `Pass the tag the OAuth client was created with (--tailscale-tag), and list it under "tagOwners" in ${TS.policy}.`,
  };
}

export type TailnetState =
  | { kind: "ready"; url: string; keyExpiry: string | null }
  | { kind: "waiting"; reason: "starting" | "approval" | "login" }
  | { kind: "problem"; problem: Problem };

type StatusJson = {
  BackendState?: unknown;
  CurrentTailnet?: { MagicDNSEnabled?: unknown } | null;
  CertDomains?: unknown;
  Self?: { KeyExpiry?: unknown } | null;
};

const BACKEND_WAITS: Record<string, "approval" | "login"> = { NeedsMachineAuth: "approval", NeedsLogin: "login" };

/** Reads `tailscale status --json`: connected with HTTPS (and its address), still on the way, or stuck on a setting. */
export function readTailscaleStatus(raw: string): TailnetState {
  let status: StatusJson;
  try {
    status = JSON.parse(raw);
  } catch {
    return { kind: "waiting", reason: "starting" };
  }
  const backend = typeof status.BackendState === "string" ? status.BackendState : "";
  const wait = Object.hasOwn(BACKEND_WAITS, backend) ? BACKEND_WAITS[backend] : undefined;
  if (wait) return { kind: "waiting", reason: wait };
  if (backend !== "Running") return { kind: "waiting", reason: "starting" };
  if (status.CurrentTailnet?.MagicDNSEnabled === false) return { kind: "problem", problem: PROBLEMS.magicDns };
  const certDomain = Array.isArray(status.CertDomains) ? status.CertDomains[0] : undefined;
  if (typeof certDomain !== "string" || certDomain === "") return { kind: "problem", problem: PROBLEMS.https };
  const expiry = status.Self?.KeyExpiry;
  return { kind: "ready", url: `https://${certDomain}`, keyExpiry: typeof expiry === "string" ? expiry : null };
}

/** Scans the tailscale container's log from the newest line back for the most recent reason it is stuck. */
export function diagnoseTailscaleLogs(logs: string, tag: string): Problem | "approval" | null {
  const lines = logs.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i] ?? "";
    if (/invalid key|unable to validate API key|key (has )?expired/i.test(line)) return PROBLEMS.key;
    if (/tags?\b.*\b(invalid|not permitted)/i.test(line)) return tagProblemFor(tag);
    if (/machine authorization required/i.test(line)) return "approval";
    if (/ensure that HTTPS is enabled|HTTPS cert support is not enabled/i.test(line)) return PROBLEMS.https;
  }
  return null;
}
