/** Bringing the instance up on the person's tailnet: join, address, HTTPS proxy and certificate. */
import { readFileSync } from "node:fs";
import {
  diagnoseTailscaleLogs,
  envValue,
  type Options,
  PROBLEMS,
  type Problem,
  readTailscaleStatus,
  TS,
  tailscaleKeyEntries,
  tailscaleKeyProblem,
  upsertEnv,
} from "../lib";
import { composeUp, inTailscale, logsOf, STARTING, waitForApp } from "./compose";
import { finish } from "./finish";
import { type Choices, type Env, type Result, SetupError } from "./outcome";
import { exec, sleep } from "./processes";
import type { Ui } from "./ui";

type Joined = { url: string; keyExpiry: string | null };

const STARTING_TAILSCALE = "Starting Tailscale (docker compose up -d tailscale)";

export async function startTailscale(opts: Options, ui: Ui, env: Env, choices: Choices): Promise<Result> {
  ui.wait(STARTING_TAILSCALE);
  await composeUp(ui, ["tailscale"]);
  const first = await joinTailnet(opts, ui, env);
  ui.ok(`On your tailnet as ${new URL(first.url).host}`);
  savePublicUrl(ui, env, first.url);

  ui.wait(STARTING.label, STARTING.detail);
  await composeUp(ui);
  const tailnet = await joinTailnet(opts, ui, env);
  // A changed TS_HOSTNAME only takes effect after the node has rejoined under its previous name.
  if (tailnet.url !== first.url) {
    ui.ok(`Renamed on your tailnet: ${new URL(tailnet.url).host}`);
    savePublicUrl(ui, env, tailnet.url);
    ui.wait(STARTING.label);
    await composeUp(ui);
  }
  const host = new URL(tailnet.url).host;
  await ensureServe(opts, ui, env, host);
  await waitForCertificate(opts, ui, host);
  ui.ok("HTTPS certificate ready");
  ui.wait("Waiting for Orbit to answer");
  const app = await waitForApp(opts.timeout);
  ui.ok(`Orbit ${app.health.version ?? ""} is up`);
  return finish(ui, "tailscale", tailnet.url, app, tailnet.keyExpiry, choices);
}

/** Writes the tailnet address as PUBLIC_URL and clears the auth key: the state volume keeps the node signed in. */
function savePublicUrl(ui: Ui, env: Env, url: string): void {
  const current = env.read() ?? "";
  const entries: Record<string, string> = { PUBLIC_URL: url };
  if (envValue(current, "TS_AUTHKEY")) entries.TS_AUTHKEY = "";
  env.save(upsertEnv(current, entries));
  ui.ok(`.env: PUBLIC_URL=${url}`);
}

/** Waits to join; at a terminal a refused or missing key is asked for again, up to three times. */
async function joinTailnet(opts: Options, ui: Ui, env: Env): Promise<Joined> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await waitForTailnet(opts, ui, Boolean(envValue(env.read(), "TS_AUTHKEY")));
    } catch (error) {
      const retry =
        error instanceof SetupError && error.problem.check === "tailscale.key" && ui.interactive && attempt <= 3;
      if (!retry) throw error;
      ui.fail(error.problem);
      const key = await ui.ask("Paste a new auth key", {
        secret: true,
        placeholder: "tskey-auth-…",
        missing: PROBLEMS.keyMissing,
        validate: tailscaleKeyProblem,
      });
      const current = env.read() ?? "";
      env.save(upsertEnv(current, tailscaleKeyEntries(key, opts.tailscaleTag, envValue(current, "TS_EXTRA_ARGS"))));
      ui.wait(STARTING_TAILSCALE);
      await composeUp(ui, ["tailscale"]);
    }
  }
}

/** What the person has to do while the setup waits, shown once above the spinner; null when nothing. */
function personNote(setting: Problem | null, approval: boolean) {
  if (setting) {
    return {
      title: setting.error,
      lines: [setting.fix, "The setup goes on once it's on."],
      label: "Waiting for that setting",
    };
  }
  if (approval) {
    return {
      title: "Waiting for approval",
      lines: [`Open ${TS.machines}, find the server marked "Needs approval", and choose Approve in its … menu.`],
      label: "Waiting for approval",
    };
  }
  return null;
}

async function waitForTailnet(opts: Options, ui: Ui, hasKey: boolean): Promise<Joined> {
  const deadline = Date.now() + opts.timeout * 1000;
  let shown = "";
  for (;;) {
    const status = await inTailscale(["status", "--json"]);
    const state = status.code === 0 ? readTailscaleStatus(status.stdout) : null;
    if (state?.kind === "ready") return state;
    // A tailnet setting can be switched on while this waits; with nobody watching, report it straight away.
    const setting = state?.kind === "problem" ? state.problem : null;
    if (setting && !ui.interactive) throw new SetupError(setting);
    const fromLogs = setting ? null : diagnoseTailscaleLogs(await logsOf("tailscale"), opts.tailscaleTag);
    if (fromLogs && fromLogs !== "approval") throw new SetupError(fromLogs);
    const waiting = state?.kind === "waiting" ? state.reason : null;
    if (waiting === "login" && !hasKey) throw new SetupError(PROBLEMS.keyMissing);
    const approval = waiting === "approval" || fromLogs === "approval";

    const note = personNote(setting, approval);
    ui.wait(note?.label ?? "Waiting for Tailscale to join your tailnet");
    if (note && note.title !== shown) {
      ui.list(note.title, note.lines, "plain");
      shown = note.title;
    }
    if (Date.now() > deadline) {
      if (setting) throw new SetupError(setting);
      if (approval) throw new SetupError(PROBLEMS.approval);
      throw new SetupError({
        check: "tailscale.timeout",
        error: `Tailscale didn't join your tailnet within ${opts.timeout} seconds.`,
        fix: "docker compose logs tailscale shows why. Run the setup again once it's fixed (--timeout waits longer).",
      });
    }
    await sleep(2000);
  }
}

/**
 * The HTTPS proxy comes from the compose file's serve config, applied once the node knows its name. A node that
 * joined while HTTPS was still off in the tailnet can be left with an empty one; restarting it applies it again.
 */
async function ensureServe(opts: Options, ui: Ui, env: Env, host: string): Promise<void> {
  const serving = async () => (await inTailscale(["serve", "status", "--json"])).stdout.includes(`"${host}:443"`);
  if (await serving()) return;
  ui.wait("Applying the HTTPS proxy (docker compose restart tailscale)");
  await exec("docker", ["compose", "restart", "tailscale"], 60_000);
  await joinTailnet(opts, ui, env);
  for (let tries = 0; tries < 10 && !(await serving()); tries++) await sleep(2000);
  if (await serving()) return;
  throw new SetupError({
    check: "tailscale.serve",
    error: "Tailscale didn't turn on the HTTPS proxy for this server.",
    fix: 'docker compose logs tailscale shows why (the lines with "serve proxy"). Run the setup again once it\'s fixed.',
  });
}

/** Fetches the certificate the proxy will serve now, so the first visit does not wait for it. */
async function waitForCertificate(opts: Options, ui: Ui, host: string): Promise<void> {
  ui.wait(`Getting the HTTPS certificate for ${host}`);
  const deadline = Date.now() + opts.timeout * 1000;
  for (;;) {
    // Only the certificate, written to stdout; the private key is never written anywhere.
    const cert = await inTailscale(["cert", "--cert-file", "-", host], Math.max(5_000, deadline - Date.now()));
    if (cert.code === 0 && cert.stdout.includes("BEGIN CERTIFICATE")) return;
    if (Date.now() > deadline) {
      const why = cert.stderr.trim().split("\n").pop() ?? "";
      throw new SetupError({
        check: "tailscale.cert",
        error: `Tailscale couldn't get an HTTPS certificate for ${host}: ${why}`,
        fix: `Check that HTTPS is on (${TS.dns}, "HTTPS Certificates"), then run the setup again. Let's Encrypt limits how often one name gets a certificate, so after many tries wait a few hours.`,
      });
    }
    await sleep(3000);
  }
}

/** Inside the image: the address comes from `tailscale status --json`, read from stdin or a file, and goes into .env. */
export async function finishFromStatus(opts: Options, ui: Ui, env: Env): Promise<Result> {
  const source = opts.tailscaleStatus === "-" ? "/dev/stdin" : (opts.tailscaleStatus as string);
  const state = readTailscaleStatus(readFileSync(source, "utf8"));
  if (state.kind === "problem") throw new SetupError(state.problem);
  if (state.kind === "waiting") {
    if (state.reason === "approval") throw new SetupError(PROBLEMS.approval);
    throw new SetupError({
      check: "tailscale.join",
      error: "Tailscale isn't on your tailnet yet.",
      fix: "Wait a minute and run the same command again. To see what it's doing, run docker compose logs tailscale.",
    });
  }
  if (env.read() === null) {
    throw new SetupError({
      check: "env",
      error: "There's no .env here.",
      fix: 'Run it in the directory with your .env and docker-compose.yml (that\'s what -v "$PWD":/work does).',
    });
  }
  if (opts.dryRun) {
    const emptied = envValue(env.read(), "TS_AUTHKEY") ? ", TS_AUTHKEY emptied" : "";
    const plan = [`.env: PUBLIC_URL=${state.url}${emptied}`];
    ui.list("The plan (--dry-run: nothing is written or started)", plan);
    ui.ending = "";
    return { ok: true, dryRun: true, network: "tailscale", plan };
  }
  savePublicUrl(ui, env, state.url);
  return finish(ui, "tailscale", state.url, null, state.keyExpiry, null, [
    "Run docker compose up -d: it starts the app with this address.",
  ]);
}
