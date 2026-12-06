/** One setup run, from reading the folder to a running instance (or to the plan, in a dry run). */
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, totalmem } from "node:os";
import { join } from "node:path";
import {
  appOnThisMachine,
  COMPOSE_FILES,
  checkGyroKey,
  checkRequirements,
  computerFiles,
  computerOffer,
  connectedConfig,
  DEFAULT_HOSTNAME,
  domainProblem,
  ENV_HEADER,
  envValue,
  gyroStep,
  HOST_TOKEN_FILE,
  installedCommands,
  isTailnetUrl,
  memoryEntries,
  type Network,
  networkOf,
  normalizeDomain,
  type Options,
  type PlanInput,
  PROBLEMS,
  planSteps,
  SIMPLE_RUNNER_HOME,
  SYSTEM_RUNNER_HOME,
  secretEntries,
  stopCommand,
  type ThisMachine,
  tailscaleKeyEntries,
  tailscaleKeyProblem,
  upsertEnv,
  wayIn,
  withNetworkProfile,
} from "../lib";
import { checkDocker, composeUp, STARTING, waitForApp } from "./compose";
import { ensureComposeFile } from "./compose-file";
import { RUNNER_HOME } from "./computer-setup";
import { startDomain } from "./domain";
import { finish, printCommands } from "./finish";
import { type Choices, type Env, type Result, results, SetupError } from "./outcome";
import { exec, readOrNull, saveSecret } from "./processes";
import {
  type Asked,
  chooseComputer,
  chooseNetwork,
  chooseRequirements,
  chooseTelemetry,
  emailEntries,
  emailPreset,
  tailscaleSteps,
} from "./questions";
import { finishFromStatus, startTailscale } from "./tailnet";
import type { Ui } from "./ui";

/** The folder's .env, kept in memory and written (owner-only) on every save. */
function folderEnv(dir: string): Env {
  const path = join(dir, ".env");
  let content = existsSync(path) ? readFileSync(path, "utf8") : null;
  return {
    read: () => content,
    save(next) {
      try {
        writeFileSync(path, next, { mode: 0o600 });
        chmodSync(path, 0o600);
      } catch (error) {
        throw new SetupError({
          check: "env",
          error: `Can't write .env in ${dir}: ${(error as Error).message}`,
          fix: "Run the setup as the user who owns this directory and its .env (ls -l shows who).",
        });
      }
      content = next;
    },
  };
}

/** The facts about this machine that decide whether it can host the agents. */
function thisMachine(): ThisMachine {
  const mac = process.platform === "darwin";
  const systemctl = spawnSync("systemctl", ["--version"], { encoding: "utf8" }).stdout ?? "";
  const configOf = (home: string) => readOrNull(join(home, "config.json"));
  return {
    platform: process.platform,
    arch: process.arch,
    memory: totalmem(),
    root: process.getuid?.() === 0,
    systemd: existsSync("/run/systemd/system"),
    bpf: /\+BPF_FRAMEWORK\b/.test(systemctl),
    apt: spawnSync("sh", ["-c", "command -v apt-get"], { stdio: "ignore" }).status === 0,
    connected:
      connectedConfig(configOf(mac ? RUNNER_HOME : SYSTEM_RUNNER_HOME)) ||
      (!mac && connectedConfig(configOf(SIMPLE_RUNNER_HOME))),
  };
}

type TailscaleSource = PlanInput["tailscale"];

/** Where the Tailscale key will come from, and the key itself once known (asking for it when someone can answer). */
async function tailscaleKey(
  opts: Options,
  ui: Ui,
  content: string | null,
  hostname: string,
  canList: boolean,
): Promise<{ source: TailscaleSource; key: string | null }> {
  let source: TailscaleSource;
  if (opts.tailscaleKey) source = "given";
  else if (envValue(content, "TS_AUTHKEY")) source = "env";
  else if (isTailnetUrl(envValue(content, "PUBLIC_URL"))) source = "joined";
  else if (ui.canAsk || canList) source = "ask";
  else source = "missing";
  let key = opts.tailscaleKey ?? null;
  if (source === "ask" && ui.canAsk) {
    tailscaleSteps(ui, hostname, opts.tailscaleTag);
    key = await ui.ask("Paste the auth key", {
      secret: true,
      placeholder: "tskey-auth-…",
      missing: PROBLEMS.keyMissing,
      validate: tailscaleKeyProblem,
    });
  }
  return { source, key };
}

const DOMAIN_NEEDED = { check: "domain", error: "A public domain is needed.", fix: "Pass --domain chat.example.com." };

/** The public domain: from the flag, .env, or asked; in a dry run, listed as a question when still unknown. */
async function publicDomain(opts: Options, ui: Ui, content: string | null, asked: Asked): Promise<string | null> {
  let domain = opts.domain ?? (envValue(content, "DOMAIN") || null);
  if (!domain && ui.canAsk) {
    const answer = await ui.ask("A public domain", {
      label: "Domain",
      placeholder: "chat.example.com",
      description: [
        "Point a DNS A record for it (and AAAA if this server has IPv6) at this server's public IP.",
        "Open ports 80 and 443 in the server's firewall: Caddy gets a Let's Encrypt certificate on them.",
      ],
      missing: DOMAIN_NEEDED,
      validate: (value) => domainProblem(normalizeDomain(value)),
    });
    domain = normalizeDomain(answer);
  }
  if (!domain && asked) asked.push("the domain");
  if (!domain && !opts.dryRun) throw new SetupError(DOMAIN_NEEDED);
  return domain;
}

export async function run(opts: Options, ui: Ui, image: boolean): Promise<Result> {
  const dir = process.cwd();
  const env = folderEnv(dir);
  const content = env.read();

  ui.intro();
  if (opts.tailscaleStatus) return finishFromStatus(opts, ui, env);

  const composeFile = COMPOSE_FILES.find((name) => existsSync(join(dir, name))) ?? null;
  const found = [content !== null ? ".env" : null, composeFile].filter(Boolean).join(" and ");
  // Inside the installer's frame, the folder and Docker were already its last lines.
  if (found) ui.note(`Found ${found} in ${dir}: only what's missing is filled in.`);
  else if (!ui.inherited) ui.note(`Setting up in ${dir}.`);

  const mac = process.platform === "darwin";
  const machine = thisMachine();
  const offer = computerOffer(machine, content, image, dir);
  // Asking for a computer this machine cannot be (say, Linux without root) stops before Docker or any question.
  if (opts.computer === "yes" && "problem" in offer) throw new SetupError(offer.problem);

  // Docker comes before any question, since nothing after it can work without Docker.
  const dockerCheck = image ? null : checkDocker();
  if (dockerCheck && "problem" in dockerCheck && !opts.dryRun) throw new SetupError(dockerCheck.problem);
  if (dockerCheck && "label" in dockerCheck && !ui.inherited) ui.ok(dockerCheck.label);

  // A dry run asks nothing; it lists what a real run would ask.
  const canList = opts.dryRun && !opts.json && opts.tailscaleStatus !== "-";
  const questions: string[] = [];
  const asked: Asked = canList ? questions : null;
  const current = networkOf(content);
  if (canList && !opts.network) {
    questions.push(`how people reach it (${current ?? "tailscale"} unless you choose otherwise)`);
  }
  let network: Network;
  if (opts.network) network = opts.network;
  else if (ui.canAsk) network = await chooseNetwork(ui, current, envValue(content, "PUBLIC_URL"));
  else network = current ?? "tailscale";

  const entries: Record<string, string> = secretEntries(content);
  const newSecrets = Object.keys(entries);
  Object.assign(entries, memoryEntries(content, machine.memory));
  const hostname = opts.hostname ?? (envValue(content, "TS_HOSTNAME") || DEFAULT_HOSTNAME);
  const port = envValue(content, "HOST_PORT") || "3000";
  let tailscale: TailscaleSource = "missing";
  let domain: string | null = null;

  if (network === "tailscale") {
    if (opts.hostname) entries.TS_HOSTNAME = opts.hostname;
    const joined = await tailscaleKey(opts, ui, content, hostname, canList);
    tailscale = joined.source;
    if (joined.key) {
      Object.assign(entries, tailscaleKeyEntries(joined.key, opts.tailscaleTag, envValue(content, "TS_EXTRA_ARGS")));
    }
    if (tailscale === "missing" && !opts.dryRun) throw new SetupError(PROBLEMS.keyMissing);
  } else if (network === "domain") {
    domain = await publicDomain(opts, ui, content, asked);
  }
  const way = wayIn(content, network, domain);
  Object.assign(entries, way.entries);
  const stop = stopCommand(content, way.profile);

  const preset = emailPreset(opts, content);
  if (canList && preset === null) questions.push("email for invitations and password resets (skip by default)");
  const email = await emailEntries(opts, ui, preset, content, network, domain, entries);

  const files = computerFiles(mac, homedir(), RUNNER_HOME, !("problem" in offer) && offer.simple);
  const computer = await chooseComputer(opts, ui, {
    offer,
    content,
    installed: installedCommands(readOrNull(files.service)),
    server: appOnThisMachine(content),
    tokenFile: join(dir, HOST_TOKEN_FILE),
    questions: asked,
    entries,
  });
  const checks =
    computer.state === "on"
      ? checkRequirements({
          mac: computer.mac,
          simple: computer.simple,
          arch: process.arch,
          exists: existsSync,
          home: homedir(),
        })
      : [];
  const requirements = await chooseRequirements(opts, ui, checks, asked);
  const telemetry = await chooseTelemetry(opts, ui, content, asked, entries);
  // The key is checked before anything is written, so a rejected key stops the run here.
  const gyro = await gyroStep({ flag: opts.gyroKey, content, dryRun: opts.dryRun, check: (key) => checkGyroKey(key) });
  if ("problem" in gyro) throw new SetupError(gyro.problem);
  Object.assign(entries, gyro.entries);
  if (gyro.said?.ok) ui.ok(gyro.said.text);
  else if (gyro.said) ui.warn(gyro.said.text);
  const choices: Choices = { computer, requirements, telemetry: telemetry.value, gyro: gyro.value };

  const plan = planSteps({
    docker: dockerCheck && "problem" in dockerCheck ? `${dockerCheck.problem.error} ${dockerCheck.problem.fix}` : null,
    questions,
    envExists: content !== null,
    newSecrets,
    network,
    publicUrl: { now: envValue(content, "PUBLIC_URL"), next: way.entries.PUBLIC_URL ?? null },
    stop,
    hostname,
    tailscale,
    domain,
    email,
    computer,
    requirements: { present: checks.filter((c) => c.present).map((c) => c.id), install: requirements },
    telemetry,
    gyro: gyro.value,
    compose: composeFile,
    start: opts.start,
    image,
  });
  if (opts.dryRun) {
    ui.list("The plan (--dry-run: nothing is written or started)", plan);
    ui.ending = "";
    return { ok: true, dryRun: true, network, ...results(choices), plan };
  }

  env.save(upsertEnv(withNetworkProfile(content ?? ENV_HEADER, way.profile), entries));
  const written = Object.keys(entries).filter((key) => key !== "TS_EXTRA_ARGS");
  ui.ok(`.env${written.length ? `: ${written.join(", ")}` : " kept as it was"} (readable by you only)`);
  const tokenFile = join(dir, HOST_TOKEN_FILE);
  if (computer.state === "on") {
    // Rewritten from .env on every run: the server reads the token from .env, the agents' computer from this file.
    saveSecret(tokenFile, envValue(env.read(), "HOST_COMPUTER_TOKEN") ?? "");
  } else if (computer.state === "off" && computer.wasOn) {
    rmSync(tokenFile, { force: true });
    ui.note("This machine stops being your agents' computer once Orbit restarts. To remove what ran them here:");
    ui.command(`${files.command} service uninstall --host`);
  }

  await ensureComposeFile(ui, dir, composeFile, network);

  if (image || !opts.start) return printCommands(ui, image, network, domain, env.read(), stop, choices);
  ui.gap();
  if (stop) await removeDroppedWayIn(ui, stop);
  if (network === "tailscale") return startTailscale(opts, ui, env, choices);
  if (network === "domain") return startDomain(opts, ui, domain as string, env, choices);
  ui.wait(STARTING.label, STARTING.detail);
  await composeUp(ui);
  const app = await waitForApp(opts.timeout);
  ui.ok(`Orbit ${app.health.version ?? ""} is up`);
  return finish(ui, network, envValue(env.read(), "PUBLIC_URL") ?? `http://localhost:${port}`, app, null, choices);
}

/** Removes the containers of a way in that .env no longer uses (see `stopCommand`). */
async function removeDroppedWayIn(ui: Ui, stop: string[]): Promise<void> {
  const command = `docker ${stop.join(" ")}`;
  const what = `the way in .env no longer uses (${command})`;
  ui.wait(`Removing ${what}`);
  const removed = await exec("docker", stop, 120_000);
  if (removed.code !== 0) {
    throw new SetupError({
      check: "compose",
      error: `${command} failed: ${removed.stderr.trim().split("\n").pop() ?? ""}`,
      fix: `Fix that, run ${command} yourself, then run the setup again.`,
    });
  }
  ui.ok(`Removed ${what}`);
}
