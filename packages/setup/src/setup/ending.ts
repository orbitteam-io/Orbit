/**
 * What the setup tells the person: the plan before it acts (the same for `--dry-run` and a live run), and the result
 * and next steps once it is done.
 */
import { renderUnicodeCompact } from "uqr";
import { COMPOSE_URL, type EmailChoice, type Network, type OnOff, type Problem, TS } from "./basics";
import {
  COMPUTER_WAIT_S,
  type ComputerPlan,
  computerCommand,
  HOST_TOKEN_FILE,
  requirementsCommand,
  SIMPLE_TOKEN_FILE,
  SIMPLE_USER,
} from "./computer";
import type { GyroChoice } from "./gyro";
import type { Requirement } from "./requirements";
import { type SshTarget, sshTunnel } from "./ssh";

/**
 * The link the Orbit phone and desktop apps open for this server (the phone reads it from the QR code). The web app's
 * "Open on phone" appends `&token=` for a one-time sign-in; see "Your phone" in SELF_HOSTING.md.
 */
export function appLink(origin: string): string {
  const query = new URLSearchParams({ server: origin });
  return `orbit://connect?${query}`;
}

/** The phone app only opens https servers (and a phone's localhost is the phone itself). */
export function hasAppLink(url: string): boolean {
  return url.startsWith("https://");
}

/** Half-block QR code drawing the light modules; on a terminal it needs light-on-dark colours (set in cli.ts). */
export function qrCode(text: string): string {
  return renderUnicodeCompact(text, { border: 2 });
}

/** The end of a run: what is shown, and what `--json` returns, including the agents' computer's failure if any. */
export function theEnd(p: {
  network: Network;
  url: string;
  app: { health: Record<string, unknown>; firstRun: boolean } | null;
  keyExpiry: string | null;
  choices: { computer: ComputerPlan["state"]; telemetry: OnOff; gyro: GyroChoice } | null;
  first?: string[];
  failed: Problem | null;
  ssh: SshTarget;
}) {
  const link = hasAppLink(p.url) ? appLink(p.url) : null;
  const later = nextSteps({
    network: p.network,
    url: p.url,
    firstRun: p.app ? p.app.firstRun : null,
    keyExpiry: p.keyExpiry,
    ssh: p.ssh,
  });
  const steps = [...(p.first ?? []), ...later];
  return {
    link,
    steps,
    result: {
      // Orbit itself is running regardless, so its address and links are reported even when its computer failed.
      ok: p.failed === null,
      ...p.failed,
      network: p.network,
      url: p.url,
      health: p.app ? p.app.health : null,
      ownerExists: p.app ? !p.app.firstRun : null,
      appLink: link,
      phoneLink: link,
      ...p.choices,
      nextSteps: steps,
    },
  };
}

export interface PlanInput {
  /** Docker's problem and fix; null when it is fine (reported above the plan) or was not checked. */
  docker: string | null;
  /** Questions a live run would ask that nothing else answers. */
  questions: string[];
  envExists: boolean;
  newSecrets: string[];
  network: Network;
  /** PUBLIC_URL in .env now, and the value written before starting (null: left as is). */
  publicUrl: { now: string | null; next: string | null };
  /** From `stopCommand`: removes the containers of a way in being dropped. */
  stop: string[] | null;
  hostname: string;
  /** Source of the Tailscale key. */
  tailscale: "given" | "env" | "joined" | "ask" | "missing";
  domain: string | null;
  email: EmailChoice | "set";
  computer: ComputerPlan;
  /** For the agents: what is already installed, and what this run installs (`--requirements`). */
  requirements: { present: string[]; install: Requirement[] };
  /** The usage statistics answer, and whether .env already held it. */
  telemetry: { value: OnOff; kept: boolean };
  /** Gyro's key: from `--gyro-key` (to check), kept from .env, or none. */
  gyro: GyroChoice;
  compose: string | null;
  start: boolean;
  image: boolean;
}

const TAILSCALE_KEY_STEP: Record<PlanInput["tailscale"], string> = {
  given: "Tailscale: join the tailnet with the key given",
  env: "Tailscale: join the tailnet with the key in .env",
  joined: "Tailscale: already on the tailnet, no key needed",
  ask: "Tailscale: show the admin console steps and ask for an auth key",
  missing: "Tailscale: stop, an auth key is needed (--tailscale-key)",
};

const EMAIL_STEP: Record<PlanInput["email"], string> = {
  skip: "email: none for now (set SMTP_URL or MILLIONSEND_API_KEY later)",
  smtp: "email: an SMTP server",
  api: "email: a Resend-compatible API",
  set: "email: keep what .env has",
};

function describeComputer(c: ComputerPlan): string {
  switch (c.state) {
    case "skipped":
      return `agents' computer: skipped. ${c.why}`;
    case "off":
      return c.wasOn
        ? `agents' computer: not this machine any more (HOST_COMPUTER_TOKEN emptied, ${HOST_TOKEN_FILE} removed)`
        : "agents' computer: not this machine (connect one later in Settings › Devices)";
    case "on": {
      const commands = `commands ${c.commands ? "on" : "off"}`;
      let how: string;
      if (c.mac) how = `this Mac, agents working as you in folders of their own, ${commands}`;
      else if (c.simple)
        how = `this machine in simple mode, every agent as the user ${SIMPLE_USER} (no sudo), ${commands}`;
      else how = "this machine, each agent a user of its own with a screen";
      return `agents' computer: ${how} (HOST_COMPUTER_TOKEN, also in ${HOST_TOKEN_FILE})`;
    }
  }
}

function describeTelemetry(t: PlanInput["telemetry"]): string {
  if (t.kept) return `usage statistics: keep what .env has (TELEMETRY=${t.value})`;
  if (t.value === "on") return "usage statistics: sent to Orbit (TELEMETRY=on)";
  return "usage statistics: not sent (TELEMETRY=off)";
}

function describeNetwork(p: PlanInput): string[] {
  switch (p.network) {
    case "tailscale":
      return [
        `network: Tailscale, COMPOSE_PROFILES=tailscale, device name ${p.hostname}`,
        TAILSCALE_KEY_STEP[p.tailscale],
      ];
    case "domain":
      return [`network: public domain ${p.domain ?? "(asked)"}, HTTPS by Caddy on ports 80 and 443`];
    case "proxy":
      return [`network: your own proxy or tunnel at ${p.publicUrl.now} (PUBLIC_URL and COMPOSE_PROFILES stay)`];
    default:
      return ["network: this machine only, http://localhost"];
  }
}

/** How the instance is started and waited for, by way in. */
function describeStart(p: PlanInput): string[] {
  if (p.network === "tailscale") {
    return [
      "start: docker compose up -d tailscale, wait until it's on the tailnet with HTTPS",
      "PUBLIC_URL: write the address Tailscale gives it (https://<device>.<tailnet>.ts.net)",
      "start: docker compose up -d, wait for the HTTPS certificate and /api/health",
    ];
  }
  if (p.network === "domain") {
    if (p.publicUrl.now === `https://${p.domain}`) return [`start: docker compose up -d, wait for https://${p.domain}`];
    return [
      "start: docker compose up -d on localhost first, wait for /api/health",
      "owner: wait for the first account (through an SSH tunnel), so nobody else can take the instance",
      `PUBLIC_URL: https://${p.domain ?? "<domain>"}, COMPOSE_PROFILES=https, then wait for the certificate`,
    ];
  }
  return ["start: docker compose up -d, wait for /api/health"];
}

/** Each step the setup is about to take; `--dry-run` prints this and a live run follows it. */
export function planSteps(p: PlanInput): string[] {
  const steps: string[] = [];
  if (p.image) steps.push("Docker: not checked here (setup inside the image)");
  else if (p.docker) steps.push(p.docker);
  if (p.questions.length > 0) steps.push(`asks: ${p.questions.join(", ")}`);

  if (p.envExists) {
    const added = p.newSecrets.length > 0 ? ` (${p.newSecrets.join(", ")})` : "";
    steps.push(`.env: keep it and add only what's missing${added}`);
  } else {
    steps.push(`.env: create it, readable by you only, with ${p.newSecrets.join(" and ")} generated`);
  }
  steps.push(...describeNetwork(p));
  if (p.publicUrl.next) {
    const replacing = p.publicUrl.now ? `, replacing ${p.publicUrl.now}` : "";
    steps.push(`PUBLIC_URL: ${p.publicUrl.next}${replacing}`);
  }
  steps.push(EMAIL_STEP[p.email]);
  steps.push(describeComputer(p.computer));
  if (p.requirements.present.length > 0) {
    steps.push(`already here for the agents: ${p.requirements.present.join(", ")}`);
  }
  steps.push(describeTelemetry(p.telemetry));
  if (p.gyro === "kept") steps.push("Gyro: keep what .env has (GYRO_API_KEY)");
  else if (p.gyro !== "off") steps.push("Gyro: GYRO_API_KEY from --gyro-key, checked when the setup runs");
  steps.push(p.compose ? `compose: use ${p.compose}` : `compose: download docker-compose.yml from ${COMPOSE_URL}`);

  if (p.image || !p.start) {
    steps.push("start: print the commands to run (docker compose up -d) and how to finish");
    return steps;
  }
  if (p.stop) steps.push(`stop: docker ${p.stop.join(" ")}, the way in it no longer uses`);
  steps.push(...describeStart(p));

  const computer = p.computer;
  if (computer.state === "on") {
    if (p.requirements.install.length > 0) {
      steps.push(`install for the agents: ${requirementsCommand(computer.install, p.requirements.install)}`);
    }
    if (computer.simple) {
      steps.push(
        `user ${SIMPLE_USER}: create it if missing (no sudo), keep its services running (loginctl enable-linger), give it ${SIMPLE_TOKEN_FILE}`,
      );
    }
    const onlyIfNeeded = computer.kept ? "if it isn't running and up to date, " : "";
    steps.push(
      `agents' computer: ${onlyIfNeeded}${computerCommand(computer.install)}, then wait up to ${COMPUTER_WAIT_S} s for it to answer`,
    );
  }

  const withLink = p.network === "proxy" ? hasAppLink(p.publicUrl.now ?? "") : p.network !== "local";
  steps.push(
    withLink
      ? "finish: the address, the link that opens the Orbit phone or desktop app on it with its QR code, and what to do next"
      : "finish: the address and what to do next",
  );
  return steps;
}

/** The phone app's sign-in screen labels (`auth.server` in the app's translations), in English and Portuguese. */
const SCAN_IN_APP = `tap "Change" next to the server, then "Scan QR code" ("Trocar" and "Escanear QR code" in Portuguese)`;

/** What the person does after the setup finishes. */
export function nextSteps(p: {
  network: Network;
  url: string;
  firstRun: boolean | null;
  keyExpiry: string | null;
  ssh: SshTarget;
}): string[] {
  const account = p.firstRun === false ? "sign in" : "create your account: the first one owns this instance";

  if (p.network === "tailscale") {
    const steps = [
      `On a computer or phone signed in to your tailnet, open ${p.url} and ${account}.`,
      `Phone: install Tailscale (${TS.download}), sign in to your tailnet, and install the Orbit app. Then point the camera at the QR code above, or on the app's sign-in screen ${SCAN_IN_APP}.`,
      `People you invite need your tailnet too: invite them to it (${TS.users}, "Invite users"), or share this server with theirs (its … menu in ${TS.machines}, "Share").`,
    ];
    if (p.keyExpiry) {
      const day = p.keyExpiry.slice(0, 10);
      steps.push(
        `In ${TS.machines}, open this server's … menu and choose "Disable Key Expiry", or it leaves your tailnet on ${day}.`,
      );
    }
    return steps;
  }

  const steps = [`Open ${p.url} and ${account}.`];
  if (p.network === "domain" || p.network === "proxy") {
    if (hasAppLink(p.url)) {
      steps.push(`Phone: point the camera at the QR code above, or on the Orbit app's sign-in screen ${SCAN_IN_APP}.`);
    }
    return steps;
  }
  const port = new URL(p.url).port || "80";
  steps.push(`On a server, open it from your computer through an SSH tunnel:\n$ ${sshTunnel(port, p.ssh)}`);
  return steps;
}
