/** The last part of a run: the agents' computer (when on), then the address, the app link with its QR code, and next steps. */
import { envValue, IMAGE, type Network, type Problem, privateStart, sshTarget, theEnd } from "../lib";
import { setUpComputer } from "./computer-setup";
import { type App, type Choices, type Result, results, SetupError } from "./outcome";
import type { Ui } from "./ui";

export async function finish(
  ui: Ui,
  network: Network,
  url: string,
  app: App | null,
  keyExpiry: string | null,
  choices: Choices | null,
  first: string[] = [],
): Promise<Result> {
  let failed: Problem | null = null;
  const computer = choices?.computer;
  if (choices && computer?.state === "on") {
    try {
      await setUpComputer(ui, computer, choices.requirements);
    } catch (error) {
      if (!(error instanceof SetupError)) throw error;
      failed = error.problem;
      ui.fail(failed);
    }
  }
  const end = theEnd({
    network,
    url,
    app,
    keyExpiry,
    choices: choices ? results(choices) : null,
    first,
    failed,
    ssh: sshTarget(process.env),
  });
  // Inside the image the app has not started yet, so this is the address it will have.
  ui.heading(app ? "Orbit is up" : "Orbit's address");
  ui.command(url);
  if (end.link) {
    ui.gap();
    ui.command(end.link, "App:");
    ui.gap();
    ui.qr(end.link);
    ui.note("Open the App link where the Orbit app is installed, or point your phone's camera here.");
  }
  ui.list("Next", end.steps, "numbered");
  return end.result;
}

/** The commands for the person to run themselves: inside the image, or with --no-start. */
export function printCommands(
  ui: Ui,
  image: boolean,
  network: Network,
  domain: string | null,
  content: string | null,
  stop: string[] | null,
  choices: Choices,
): Result {
  const port = envValue(content, "HOST_PORT") || "3000";
  const orbitImage = envValue(content, "ORBIT_IMAGE") || IMAGE;
  const setup = `docker run --rm -i --user "$(id -u):$(id -g)" -v "$PWD":/work -w /work ${orbitImage} setup`;
  let start: string[];
  if (image && network === "tailscale") {
    start = [
      "docker compose up -d tailscale",
      `Once Tailscale is on your tailnet (about a minute), write its address into .env:\n$ docker compose exec -T tailscale tailscale status --json | ${setup} --tailscale-status -`,
      "docker compose up -d (starts the app with that address)",
    ];
  } else if (image && network === "domain") {
    start = [
      "docker compose up -d",
      ...privateStart({ domain: domain as string, port, ssh: sshTarget(process.env) }).steps,
      `Then in .env set PUBLIC_URL=https://${domain} and add https to COMPOSE_PROFILES, and run docker compose up -d.`,
    ];
  } else {
    start = ["docker compose up -d"];
    if (!image) {
      start.push(
        choices.computer.state === "on"
          ? "Run the setup again: it waits for the instance, makes this machine the agents' computer and prints its address."
          : "Run the setup again: it waits for the instance and prints its address.",
      );
    }
  }
  const commands = stop ? [`docker ${stop.join(" ")} (the way in .env no longer uses)`, ...start] : start;
  ui.list("Next, in this directory", commands, "numbered");
  ui.ending = "";
  return { ok: true, network, started: false, ...results(choices), nextSteps: commands };
}
