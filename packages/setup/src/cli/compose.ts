/** Driving Docker Compose: the Docker check, `up`, logs, commands inside containers, and waiting for the app. */
import {
  diagnoseAppLogs,
  diagnoseCompose,
  diagnoseDocker,
  dockerProblems,
  lastLine,
  MIN_COMPOSE,
  type Problem,
  versionAtLeast,
} from "../lib";
import { type App, SetupError } from "./outcome";
import { docker, exec, showTail, sleep, streamed } from "./processes";
import type { Ui } from "./ui";

/** Label and detail of the wait for `docker compose up -d`, which downloads the images the first time. */
export const STARTING = {
  label: "Starting Orbit (docker compose up -d)",
  detail: "The first time downloads about 2 GB.",
};

/** Docker's server version and a recent enough Compose, or what is wrong. */
export function checkDocker(): { label: string } | { problem: Problem } {
  const known = dockerProblems(process.platform);
  const server = docker(["version", "--format", "{{.Server.Version}}"]);
  if (server.code === -1) return { problem: known.missing };
  if (server.code !== 0) return { problem: diagnoseDocker(server.stderr, process.platform) };
  const compose = docker(["compose", "version", "--short"]);
  if (compose.code !== 0) return { problem: known.compose };
  const version = compose.stdout.trim().replace(/^v/, "");
  if (!versionAtLeast(version, MIN_COMPOSE)) return { problem: known.composeOld(version) };
  return { label: `Docker ${server.stdout.trim()} with Compose ${version}` };
}

/** `docker compose up -d`, for some services or all; a failure is explained by `diagnoseCompose` when it can be. */
export async function composeUp(ui: Ui, services: string[] = []): Promise<void> {
  const { code, output } = await streamed(ui, "docker", ["compose", "up", "-d", "--quiet-pull", ...services]);
  if (code === 0) return;
  showTail(ui, output);
  const known = diagnoseCompose(output, process.platform);
  throw new SetupError(
    known ?? {
      check: "compose",
      error: `docker compose up failed: ${lastLine(output)}`,
      fix: "Fix what the output above says, then run the setup again.",
    },
  );
}

/** A service's latest 80 log lines, without colours or Compose's prefix. */
export async function logsOf(service: string): Promise<string> {
  const ran = await exec("docker", ["compose", "logs", "--no-color", "--no-log-prefix", "--tail", "80", service]);
  return ran.stdout;
}

/** Runs the `tailscale` CLI inside its container. */
export function inTailscale(args: string[], timeoutMs = 20_000) {
  return exec("docker", ["compose", "exec", "-T", "tailscale", "tailscale", ...args], timeoutMs);
}

/** Run inside the app's container, so it works whatever port is published: health, and whether an owner exists. */
const APP_PROBE = `const p = process.env.PORT || 3000;
const get = (path) => fetch("http://127.0.0.1:" + p + path).then((r) => r.json());
Promise.all([get("/api/health"), get("/api/app/auth-config")]).then(
  ([health, auth]) => console.log(JSON.stringify({ health, firstRun: auth.firstRun })),
  () => process.exit(1),
);`;

async function probeApp(): Promise<{ app: App | null; ran: boolean }> {
  const probe = await exec("docker", ["compose", "exec", "-T", "orbit", "bun", "-e", APP_PROBE], 20_000);
  if (probe.code !== 0) return { app: null, ran: false };
  try {
    return { app: JSON.parse(probe.stdout) as App, ran: true };
  } catch {
    return { app: null, ran: true }; // not answering with JSON yet
  }
}

/**
 * Polls until /api/health is ok and `until` holds. If the app is healthy but `until` never holds, the timeout reports
 * `notYet` instead of the generic health failure. A configuration the app refuses stops the wait at once.
 */
export async function waitForApp(
  timeoutS: number,
  until: (app: App) => boolean = () => true,
  notYet?: Problem,
): Promise<App> {
  const deadline = Date.now() + timeoutS * 1000;
  for (;;) {
    const { app, ran } = await probeApp();
    let healthy = false;
    if (app) {
      healthy = app.health?.status === "ok";
      if (healthy && until(app)) return app;
    } else if (!ran) {
      const refused = diagnoseAppLogs(await logsOf("orbit"));
      if (refused) throw new SetupError(refused);
    }
    if (Date.now() > deadline) {
      if (healthy && notYet) throw new SetupError(notYet);
      throw new SetupError({
        check: "app.health",
        error: `The app didn't answer /api/health within ${timeoutS} seconds.`,
        fix: "docker compose logs orbit shows why. Run the setup again once it's fixed (--timeout waits longer).",
      });
    }
    await sleep(2000);
  }
}
