/**
 * Making this server its own agents' computer: whether it can be, the questions that decide it, and the command
 * that installs the runner service.
 */
import { randomBytes } from "node:crypto";
import { GUIDE_URL, INSTALL_URL, type OnOff, type Platform, type Problem, type YesNo } from "./basics";
import { envFlag, envValue, quoteEnvValue } from "./env-file";
import type { Requirement } from "./requirements";

/** Kept next to .env. The runner service reads HOST_COMPUTER_TOKEN from this file, never from its command line. */
export const HOST_TOKEN_FILE = "host-computer-token";
/** A "4 GB" server reports somewhat less, because the kernel reserves part of it. */
const MIN_MEMORY = 3.5 * 1024 ** 3;
export const COMPUTER_WAIT_S = 90;

export interface ThisMachine {
  platform: Platform;
  /** `process.arch`. Linux on ARM gives the agents Chromium instead of Chrome (ADR 0153). */
  arch: string;
  /** Total memory, in bytes. */
  memory: number;
  root: boolean;
  /** Whether systemd is the init system; on Linux the runner is a systemd unit. */
  systemd: boolean;
  /**
   * Whether systemd was built with BPF_FRAMEWORK (`systemctl --version`). It is what keeps each agent's user away
   * from the others' ports, and no agent process starts without it.
   */
  bpf: boolean;
  /** Whether apt-get exists; the computers' installer uses it for the screen and browser packages. */
  apt: boolean;
  /** Already registered with an Orbit as a computer (see `connectedConfig`). */
  connected: boolean;
}

/**
 * Either why this machine cannot serve, or how it would and the default answer. `simple` is set on Linux whose
 * systemd lacks BPF_FRAMEWORK (Ubuntu's): agents cannot each get their own user there, so they share one without
 * sudo (`SIMPLE_USER`, ADR 0153 §5).
 */
export type ComputerOffer = { mac: boolean; simple: boolean; yes: boolean; why: string | null } | { problem: Problem };

/**
 * A setting the server refuses to combine with HOST_COMPUTER_TOKEN (`loadConfig` in packages/config), and the value
 * that resolves the conflict; null when there is none.
 */
export function hostTokenConflict(content: string | null): { now: string; off: string } | null {
  if (envFlag(content, "ALLOW_SIGNUP")) return { now: "ALLOW_SIGNUP=true", off: "ALLOW_SIGNUP=false" };
  if (envValue(content, "MACHINE_PROVISIONING") === "external") {
    return { now: "MACHINE_PROVISIONING=external", off: "MACHINE_PROVISIONING=off" };
  }
  return null;
}

const LATER = "connect a computer later in Settings › Devices";

/**
 * Whether this machine can host the agents, and the default answer when nobody is asked: yes, unless it is a Linux
 * machine with too little memory for the agents' screens or without apt-get for their packages (then `why` explains).
 * `dir` is the setup's folder, quoted into the command a non-root user should rerun.
 */
export function computerOffer(
  machine: ThisMachine,
  content: string | null,
  image: boolean,
  dir: string,
): ComputerOffer {
  const refuse = (error: string, fix: string): ComputerOffer => ({ problem: { check: "computer", error, fix } });
  if (image) {
    return refuse(
      "Inside the image, the setup can't make this machine the agents' computer.",
      `Run the installer on the server for this folder instead, with --dir <folder> --computer yes: ${GUIDE_URL}#computers`,
    );
  }
  const conflict = hostTokenConflict(content);
  if (conflict) {
    return conflict.off === "ALLOW_SIGNUP=false"
      ? refuse(
          "Sign-up is open here (ALLOW_SIGNUP=true), and this machine works for agents only while people join by invitation.",
          `Set ALLOW_SIGNUP=false in .env, or ${LATER}.`,
        )
      : refuse(
          "Each workspace here gets a computer of its own from a provisioner (MACHINE_PROVISIONING=external), and no other computer joins it.",
          "Set MACHINE_PROVISIONING=off in .env to use this machine instead.",
        );
  }

  const mac = machine.platform === "darwin";
  if (!mac) {
    if (machine.platform !== "linux") return refuse("The agents' computer runs on Linux or a Mac.", `So ${LATER}.`);
    // Root is needed even in simple mode, which creates the shared user.
    if (!machine.root) {
      return refuse(
        "Making this machine your agents' computer needs root: the setup adds users and a service for them.",
        `Run it as root, in this folder (curl -fsSL ${INSTALL_URL} | sudo sh -s -- --dir ${quoteEnvValue(dir)} --computer yes), or ${LATER}.`,
      );
    }
    if (!machine.systemd) {
      return refuse("The agents' computer runs as a system service, and systemd isn't running here.", `So ${LATER}.`);
    }
  }
  if (machine.connected) {
    // Installing would replace its service, and the Orbit it serves now would lose it.
    return refuse(
      "This machine is already connected to Orbit as a computer, so it can't also be this server's own.",
      `Its connection stays as it is. So ${LATER}.`,
    );
  }
  if (mac) return { mac: true, simple: false, yes: true, why: null };

  const simple = !machine.bpf;
  if (!machine.apt) {
    return {
      mac,
      simple,
      yes: false,
      why: "This machine has no apt-get, so the packages agents' screens and browsers need would be yours to install.",
    };
  }
  if (machine.memory >= MIN_MEMORY) return { mac, simple, yes: true, why: null };
  const gigabytes = Number((machine.memory / 1024 ** 3).toFixed(1));
  return {
    mac,
    simple,
    yes: false,
    why: `This machine has ${gigabytes} GB of memory. Each agent's screen needs about 0.2 GB, and its browser 0.6 GB more.`,
  };
}

/** A runner's config.json belongs to a connected computer when it holds a non-empty token (the installer checks it too). */
export function connectedConfig(text: string | null): boolean {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text ?? "null");
  } catch {
    return false;
  }
  const token = (parsed as { token?: unknown } | null)?.token;
  return typeof token === "string" && token.length > 0;
}

/**
 * The answer .env remembers: "on" holds a token; "off" is the key present but empty (the server treats that as
 * unset); null means the question was never answered.
 */
export function computerOf(content: string | null): OnOff | null {
  const token = envValue(content, "HOST_COMPUTER_TOKEN");
  if (token === null) return null;
  return token ? "on" : "off";
}

/**
 * The address this machine uses to reach its own Orbit: the one Compose publishes on (`BIND_ADDRESS`, `HOST_PORT`),
 * or loopback when it listens on every interface.
 */
export function appOnThisMachine(content: string | null): string {
  const bind = envValue(content, "BIND_ADDRESS") || "127.0.0.1";
  const host = bind === "0.0.0.0" || bind === "[::]" ? "127.0.0.1" : bind;
  return `http://${host}:${envValue(content, "HOST_PORT") || "3000"}`;
}

/** Simple mode: the single user all agents run as (without sudo), its home, and its own copy of the token file. */
export const SIMPLE_USER = "orbit";
export const SIMPLE_HOME = `/home/${SIMPLE_USER}`;
export const SIMPLE_RUNNER_HOME = `${SIMPLE_HOME}/.orbit-runner`;
export const SIMPLE_TOKEN_FILE = `${SIMPLE_HOME}/${HOST_TOKEN_FILE}`;

/** Shown with the simple-mode question: why agents cannot have their own users, and what sharing one implies. */
export const SIMPLE_MODE_WHY = [
  "This machine can't give each agent a user of its own: its systemd isn't built with BPF_FRAMEWORK (Ubuntu's isn't; Debian 13's is).",
  `In simple mode all agents work as one user, ${SIMPLE_USER}, without sudo: they can see each other's folders, but not yours or the server's.`,
];

export interface ComputerInstall {
  /** The address this machine reaches Orbit at. */
  server: string;
  script: string;
  args: string[];
  /** In simple mode the installer runs as this user rather than root. */
  user?: string;
}

/**
 * The server's own computer installer, fetched from the address this machine reaches it at (`appOnThisMachine`),
 * which may differ from what people use (a tailnet name served from inside a container). On Linux every agent gets a
 * user and a screen; on a Mac the agents work as the person.
 */
export function computerInstall(p: {
  mac: boolean;
  simple?: boolean;
  server: string;
  tokenFile: string;
  commands: boolean;
}): ComputerInstall {
  const args: string[] = [];
  if (!p.mac && !p.simple) args.push("--system", "--desktop");
  args.push("--server", p.server, "--host-token-file", p.simple ? SIMPLE_TOKEN_FILE : p.tokenFile);
  if (!p.commands) args.push("--no-exec");
  const install: ComputerInstall = { server: p.server, script: `${p.server}/api/machines/install.sh`, args };
  if (p.simple) install.user = SIMPLE_USER;
  return install;
}

/** The install as one shell line. */
export function computerCommand(install: ComputerInstall): string {
  const asUser = install.user ? `runuser -u ${install.user} -- ` : "";
  return `curl -fsSL ${install.script} | ${asUser}sh -s -- ${install.args.map(quoteEnvValue).join(" ")}`;
}

/** The same installer asked only for the chosen requirements, run as root. */
export function requirementsCommand(install: ComputerInstall, list: Requirement[]): string {
  return `curl -fsSL ${install.script} | sh -s -- --requirements ${list.join(",")}`;
}

/** What this run will do about the agents' computer (a dry run assumes the default answers). */
export type ComputerPlan =
  | {
      state: "on";
      mac: boolean;
      /** Every agent as `SIMPLE_USER` (`ComputerOffer.simple`). */
      simple: boolean;
      commands: boolean;
      install: ComputerInstall;
      /** Already on and nothing asked to change it: reinstalled only if it needs to be. */
      kept: boolean;
    }
  /** `wasOn`: this run is turning it off. */
  | { state: "off"; wasOn: boolean }
  | { state: "skipped"; why: string };

export type ComputerDecision =
  | { ask: "computer" | "commands"; yes: boolean }
  | { plan: ComputerPlan; entries: Record<string, string> }
  | { problem: Problem };

/**
 * Works out the next question (with its default) or the final plan and its .env lines, from the flags, .env, what is
 * installed, and the answers so far. .env records the answer (a token for yes, an empty key for no) so a later run
 * asks nothing; whether agents may run commands is read back from the installed service.
 */
export function decideComputer(p: {
  offer: ComputerOffer;
  content: string | null;
  computer?: YesNo;
  commands?: YesNo;
  /** Commands allowed by the service installed here (`installedCommands`); null when none is installed. */
  installed: boolean | null;
  answers: { on?: boolean; commands?: boolean };
  server: string;
  tokenFile: string;
}): ComputerDecision {
  const saved = computerOf(p.content);
  const turnOff = (): ComputerDecision => ({
    plan: { state: "off", wasOn: saved === "on" },
    entries: saved === "off" ? {} : { HOST_COMPUTER_TOKEN: "" },
  });

  if ("problem" in p.offer) {
    const { problem } = p.offer;
    if (p.computer === "yes") return { problem };
    if (p.computer === "no" || saved === "off") return turnOff();
    const conflict = hostTokenConflict(p.content);
    if (saved === "on" && conflict) {
      return {
        problem: {
          check: "computer",
          error: `Orbit doesn't start with this machine's token (HOST_COMPUTER_TOKEN in .env) and ${conflict.now} together.`,
          fix: `Set ${conflict.off} in .env, or run the setup again with --computer no.`,
        },
      };
    }
    return { plan: { state: "skipped", why: `${problem.error} ${problem.fix}` }, entries: {} };
  }

  let on: boolean | undefined;
  if (p.computer) on = p.computer === "yes";
  else if (saved) on = saved === "on";
  else on = p.answers.on;
  if (on === undefined) return { ask: "computer", yes: p.offer.yes };
  if (!on) return turnOff();

  const { mac, simple } = p.offer;
  // Commands are on by default everywhere (a product decision). A Mac still asks, since agents act as the person
  // there, with yes preselected; a computer that was already on keeps saying yes.
  let commands: boolean | undefined;
  if (p.commands) commands = p.commands === "yes";
  else if (typeof p.installed === "boolean") commands = p.installed;
  else if (!mac || saved === "on") commands = true;
  else commands = p.answers.commands;
  if (commands === undefined) return { ask: "commands", yes: true };

  return {
    plan: {
      state: "on",
      mac,
      simple,
      commands,
      install: computerInstall({ mac, simple, server: p.server, tokenFile: p.tokenFile, commands }),
      kept: saved === "on" && !p.computer && !p.commands,
    },
    entries: saved === "on" ? {} : { HOST_COMPUTER_TOKEN: randomBytes(48).toString("base64") },
  };
}
