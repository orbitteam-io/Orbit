/**
 * Installing this machine as the agents' computer once Orbit answers: what the agents need, then the server's own
 * installer, then up to `COMPUTER_WAIT_S` for the runner's first answer to the server, read from its own log. A slow
 * first answer is only a warning, since the runner keeps trying. A computer kept from an earlier run is left alone
 * while it is up to date.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, chownSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  COMPUTER_PROBLEMS,
  COMPUTER_WAIT_S,
  type ComputerPlan,
  computerFiles,
  computerUpToDate,
  HOST_LAUNCHD_LABEL,
  HOST_SERVICE,
  HOST_TOKEN_FILE,
  hostState,
  lastLine,
  type Requirement,
  requirementsCommand,
  SIMPLE_HOME,
  SIMPLE_TOKEN_FILE,
  SIMPLE_USER,
} from "../lib";
import { SetupError } from "./outcome";
import { exec, readFrom, readOrNull, showTail, sleep, streamed, succeeds } from "./processes";
import type { Ui } from "./ui";

/** The runner's home for whoever runs the setup, chosen the way the computers' installer chooses it. */
export const RUNNER_HOME = process.env.ORBIT_RUNNER_HOME || join(homedir(), ".orbit-runner");

type Computer = Extract<ComputerPlan, { state: "on" }>;

/**
 * Simple mode's shared user (`SIMPLE_USER`): created when missing (no sudo, no password), allowed to keep services
 * running without a login (`loginctl enable-linger`), and given its own copy of the token. Returns its uid.
 */
async function prepareSimpleUser(): Promise<number> {
  if (!succeeds("id", ["-u", SIMPLE_USER])) {
    const made = await exec("useradd", ["-m", "-d", SIMPLE_HOME, "-s", "/bin/bash", SIMPLE_USER], 30_000);
    if (made.code !== 0) {
      throw new SetupError({
        check: "computer.user",
        error: `Making the user ${SIMPLE_USER} failed: ${lastLine(made.stderr)}`,
        fix: `Make it yourself (useradd -m -s /bin/bash ${SIMPLE_USER}), then run the setup again: Orbit itself is up.`,
      });
    }
  }
  const id = (flag: string) => Number(spawnSync("id", [flag, SIMPLE_USER], { encoding: "utf8" }).stdout.trim());
  const uid = id("-u");
  const gid = id("-g");
  const linger = await exec("loginctl", ["enable-linger", SIMPLE_USER], 30_000);
  const bus = `/run/user/${uid}/bus`;
  for (let tries = 0; tries < 30 && !existsSync(bus); tries++) await sleep(500);
  if (linger.code !== 0 || !existsSync(bus)) {
    throw new SetupError({
      check: "computer.user",
      error: `The user ${SIMPLE_USER}'s services didn't start (loginctl enable-linger ${SIMPLE_USER}): ${lastLine(linger.stderr) || `no ${bus}`}`,
      fix: "Check that systemd-logind runs here, then run the setup again: Orbit itself is up.",
    });
  }
  writeFileSync(SIMPLE_TOKEN_FILE, readFileSync(join(process.cwd(), HOST_TOKEN_FILE)), { mode: 0o600 });
  chmodSync(SIMPLE_TOKEN_FILE, 0o600);
  chownSync(SIMPLE_TOKEN_FILE, uid, gid);
  return uid;
}

/** Whether the runner service is active, by the service manager of its mode. */
function serviceRunning(computer: Computer): boolean {
  if (computer.mac) return succeeds("launchctl", ["print", `gui/${process.getuid?.() ?? 0}/${HOST_LAUNCHD_LABEL}`]);
  if (computer.simple) {
    return succeeds("systemctl", ["--user", "-M", `${SIMPLE_USER}@`, "is-active", "--quiet", HOST_SERVICE]);
  }
  return succeeds("systemctl", ["is-active", "--quiet", HOST_SERVICE]);
}

/** The runner as the server serves it now; null when it cannot be fetched. */
async function servedRunner(server: string): Promise<string | null> {
  try {
    const response = await fetch(`${server}/runner/orbit-runner.mjs`, { signal: AbortSignal.timeout(30_000) });
    return response.ok ? await response.text() : null;
  } catch {
    return null;
  }
}

export async function setUpComputer(ui: Ui, computer: Computer, requirements: Requirement[] = []): Promise<void> {
  const what = computer.mac ? "this Mac" : "this machine";
  const files = computerFiles(computer.mac, homedir(), RUNNER_HOME, computer.simple);
  // The runner's log: its systemd journal on Linux (the user unit's in simple mode) or its log file on a Mac, either
  // since a moment (time or byte offset) or the latest lines.
  const unit = computer.simple ? [`_SYSTEMD_USER_UNIT=${HOST_SERVICE}.service`] : ["-u", HOST_SERVICE];
  const readLog = async (since: { at: number; offset: number } | null): Promise<string> => {
    if (files.log) return readFrom(files.log, since ? since.offset : null);
    const window = since ? ["--since", `@${since.at}`] : ["-n", "1000"];
    return (await exec("journalctl", [...unit, "-o", "cat", "--no-pager", ...window], 10_000)).stdout;
  };

  let cachedScript: string | null = null;
  const installerScript = async (): Promise<string> => {
    if (cachedScript !== null) return cachedScript;
    try {
      const response = await fetch(computer.install.script, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      cachedScript = await response.text();
      return cachedScript;
    } catch (error) {
      throw new SetupError({
        check: "computer.install",
        error: `Couldn't download the agents' computer's installer from ${computer.install.script}: ${(error as Error).message}`,
        fix: "Run the setup again: Orbit itself is up.",
      });
    }
  };

  // The agents' requirements come first: as root on Linux in every mode, as this user on a Mac.
  if (requirements.length > 0) {
    const listed = requirements.join(",");
    ui.wait(`Installing for the agents: ${requirements.join(", ")}`, "A few minutes the first time.");
    const installed = await streamed(ui, "sh", ["-s", "--", "--requirements", listed], await installerScript());
    if (installed.code !== 0) {
      showTail(ui, installed.output);
      throw new SetupError({
        check: "computer.requirements",
        error: `Installing what the agents need failed: ${lastLine(installed.output)}`,
        fix: `Fix what the output above says, then run the setup again (or ${requirementsCommand(computer.install, requirements)}): Orbit itself is up.`,
      });
    }
    ui.ok(`Installed for the agents: ${requirements.join(", ")}`);
  }

  if (computer.kept) {
    ui.wait(`Checking ${what} as your agents' computer`);
    const served = await servedRunner(computer.install.server);
    const running = serviceRunning(computer);
    const state = hostState(await readLog(null));
    if (computerUpToDate({ kept: true, running, state, installed: readOrNull(files.bundle), served })) {
      ui.ok(`Agents' computer: ${what}`);
      return;
    }
  }

  let detail: string | null = "A user and a screen for each, and the packages they need: a few minutes the first time.";
  if (computer.mac) detail = null;
  else if (computer.simple) detail = `In simple mode, as the user ${SIMPLE_USER}.`;
  ui.wait(`Setting up ${what} for your agents`, detail);
  const since = {
    at: Math.floor(Date.now() / 1000),
    offset: files.log && existsSync(files.log) ? statSync(files.log).size : 0,
  };
  const script = await installerScript();
  let installed: { code: number | null; output: string };
  if (computer.simple) {
    const uid = await prepareSimpleUser();
    const asUser = [
      "-u",
      SIMPLE_USER,
      "--",
      "env",
      `HOME=${SIMPLE_HOME}`,
      `XDG_RUNTIME_DIR=/run/user/${uid}`,
      `DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/${uid}/bus`,
    ];
    installed = await streamed(ui, "runuser", [...asUser, "sh", "-s", "--", ...computer.install.args], script);
  } else {
    installed = await streamed(ui, "sh", ["-s", "--", ...computer.install.args], script);
  }
  if (installed.code !== 0) {
    showTail(ui, installed.output);
    throw new SetupError({
      check: "computer.install",
      error: `Setting up the agents' computer failed: ${lastLine(installed.output)}`,
      fix: "Fix what the output above says, then run the setup again: Orbit itself is up.",
    });
  }

  ui.wait(`Waiting for ${what} to answer Orbit`);
  const deadline = Date.now() + COMPUTER_WAIT_S * 1000;
  for (;;) {
    const state = hostState(await readLog(since));
    if (state === "on") {
      ui.ok(`Agents' computer: ${what}${computer.simple ? ` (simple mode, as ${SIMPLE_USER})` : ""}`);
      return;
    }
    if (state === "off" || state === "refused" || state === "no_token") throw new SetupError(COMPUTER_PROBLEMS[state]);
    if (Date.now() > deadline) {
      const where = files.log ?? `journalctl ${unit.join(" ")}`;
      ui.warn(`Agents' computer: set up, but it hasn't answered Orbit yet. It keeps trying. Its log: ${where}`);
      return;
    }
    await sleep(2000);
  }
}
