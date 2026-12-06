/** Making sure the folder has a compose file that includes the service the chosen way in needs. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COMPOSE_URL, isComposeFile, type Network } from "../lib";
import { SetupError } from "./outcome";
import type { Ui } from "./ui";

const WAY_IN_SERVICE: Partial<Record<Network, string>> = { tailscale: "tailscale", domain: "caddy" };

async function download(): Promise<string> {
  const response = await fetch(COMPOSE_URL, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.text();
  if (!isComposeFile(body)) throw new Error("what came back isn't a compose file");
  return body;
}

/**
 * Keeps an existing compose file that already has the needed service. One from an older release, without it, is
 * replaced after asking (or refused without a terminal); a folder without one gets the current file.
 */
export async function ensureComposeFile(ui: Ui, dir: string, file: string | null, network: Network): Promise<void> {
  const service = WAY_IN_SERVICE[network] ?? null;
  if (file) {
    const text = readFileSync(join(dir, file), "utf8");
    if (!service || new RegExp(`^ {2}${service}:`, "m").test(text)) return;
    const outdated = {
      check: "compose",
      error: `${file} has no ${service} service: it's from an older release.`,
      fix: `Download the current one (your settings live in .env): curl -fsSLO ${COMPOSE_URL}, then run the setup again.`,
    };
    if (!ui.interactive) throw new SetupError(outdated);
    const replace = await ui.confirm(outdated.error, "Download the current one over it? Settings stay in .env.", true);
    if (!replace) throw new SetupError(outdated);
  }
  // The outdated file itself is overwritten: Compose would keep reading a compose.yaml beside a newer
  // docker-compose.yml.
  const target = file ?? "docker-compose.yml";
  ui.wait(`Downloading ${target}`);
  try {
    writeFileSync(join(dir, target), await download());
  } catch (error) {
    throw new SetupError({
      check: "compose.download",
      error: `Couldn't download docker-compose.yml: ${(error as Error).message}`,
      fix: `Download it into this directory yourself, curl -fsSLO ${COMPOSE_URL}, then run the setup again.`,
    });
  }
  ui.ok(`${target} downloaded`);
}
