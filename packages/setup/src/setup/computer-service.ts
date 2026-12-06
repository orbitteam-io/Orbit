/**
 * The runner service once installed: where its files live, what its unit says, and the state it last logged.
 */
import { join } from "node:path";
import type { Problem } from "./basics";
import { SIMPLE_HOME, SIMPLE_RUNNER_HOME } from "./computer";

/** Names the computers' installer gives the service: the systemd unit and the launchd label. */
export const HOST_SERVICE = "orbit-runner";
export const HOST_LAUNCHD_LABEL = "com.cyryxlabs.orbit.runner";
/** Home of the root runner on Linux; a computer in system mode keeps its token in config.json there. */
export const SYSTEM_RUNNER_HOME = "/var/lib/orbit-runner";

export function hostLogFile(runnerHome: string): string {
  return join(runnerHome, "runner.log");
}

/** Where the installer puts the service definition, the runner bundle, its command and (on a Mac) its log. */
export function computerFiles(mac: boolean, home: string, runnerHome: string, simple = false) {
  if (simple) {
    return {
      service: `${SIMPLE_HOME}/.config/systemd/user/${HOST_SERVICE}.service`,
      bundle: `${SIMPLE_RUNNER_HOME}/orbit-runner.mjs`,
      command: `${SIMPLE_RUNNER_HOME}/bin/orbit-runner`,
      log: null,
    };
  }
  if (!mac) {
    return {
      service: `/etc/systemd/system/${HOST_SERVICE}.service`,
      bundle: "/opt/orbit-runner/orbit-runner.mjs",
      command: "/usr/local/bin/orbit-runner",
      log: null,
    };
  }
  return {
    service: join(home, "Library", "LaunchAgents", `${HOST_LAUNCHD_LABEL}.plist`),
    bundle: join(runnerHome, "orbit-runner.mjs"),
    command: join(runnerHome, "bin", "orbit-runner"),
    log: hostLogFile(runnerHome),
  };
}

/** The runner's arguments from a systemd unit (ExecStart) or a launchd plist (ProgramArguments). */
function serviceArguments(service: string): string | undefined {
  const unit = /^ExecStart=(.*)$/m.exec(service);
  if (unit) return unit[1];
  return /<key>ProgramArguments<\/key>([\s\S]*?)<\/array>/.exec(service)?.[1];
}

/** Whether the installed service lets agents run commands; null when it is not this server's own computer (`host`). */
export function installedCommands(service: string | null): boolean | null {
  const args = serviceArguments(service ?? "");
  if (!args) return null;
  if (!/(^|[\s>"])host(?=[\s<"]|$)/.test(args)) return null;
  return !args.includes("--no-exec");
}

export type HostState = "on" | "off" | "refused" | "unreachable" | "no_token";

/**
 * A computer kept from an earlier run is left alone when it is running, in sync with the server and on the runner
 * version the server serves. Reinstalling restarts it, which would interrupt its agents.
 */
export function computerUpToDate(p: {
  kept: boolean;
  running: boolean;
  state: HostState | null;
  /** The runner installed here, and the one the server offers now. */
  installed: string | null;
  served: string | null;
}): boolean {
  if (!p.kept || !p.running || p.state !== "on") return false;
  return p.installed !== null && p.installed === p.served;
}

/** The lines `orbit-runner host` writes when its state changes (`host.ts`), after the timestamp. */
const STATE_LINES: ReadonlyArray<readonly [HostState, RegExp]> = [
  ["on", /^\S+ serving \d+ organizations?$/],
  ["off", /^\S+ the server has this computer turned off\b/],
  ["refused", /^\S+ the server refused this computer's token\b/],
  ["unreachable", /^\S+ can't reach .*; trying again$/],
  ["no_token", /^\S+ no HOST_COMPUTER_TOKEN to show the server\b/],
];

/** The most recent state in the runner's log; null until it has synced with the server once. */
export function hostState(log: string): HostState | null {
  let latest: HostState | null = null;
  for (const raw of log.split("\n")) {
    const line = raw.trim();
    for (const [state, pattern] of STATE_LINES) {
      if (pattern.test(line)) {
        latest = state;
        break;
      }
    }
  }
  return latest;
}

export const COMPUTER_PROBLEMS = {
  off: {
    check: "computer.off",
    error: "Orbit runs without this machine's token (HOST_COMPUTER_TOKEN in .env).",
    fix: "Run docker compose up -d --force-recreate orbit, then the setup again.",
  },
  refused: {
    check: "computer.token",
    error: "Orbit refused this machine's token: host-computer-token and HOST_COMPUTER_TOKEN in .env differ.",
    fix: "Run the setup again: it writes the file from .env.",
  },
  no_token: {
    check: "computer.token",
    error: "The agents' computer can't read its token, host-computer-token.",
    fix: "Run the setup again: it writes the file from .env.",
  },
} satisfies Record<string, Problem>;
