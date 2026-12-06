/** Docker and Compose: version checks, and what their common failures mean in plain words. */
import { MIN_COMPOSE, type Platform, type Problem } from "./basics";

function versionParts(text: string): number[] | null {
  const match = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** Compares the first three numbers of versions such as `2.29.7` or `v2.29.7-desktop.1`. */
export function versionAtLeast(version: string, min: string): boolean {
  const have = versionParts(version);
  const need = versionParts(min);
  if (have === null || need === null) return false;
  const differs = [0, 1, 2].find((i) => have[i] !== need[i]);
  return differs === undefined || (have[differs] ?? 0) > (need[differs] ?? 0);
}

const LINUX_INSTALL = "curl -fsSL https://get.docker.com | sudo sh";

function desktopGuide(platform: Platform): string {
  const os = platform === "win32" ? "windows" : "mac";
  return `https://docs.docker.com/desktop/setup/install/${os}-install/`;
}

/** The ways Docker itself can be missing or unusable, with fixes for this operating system. */
export function dockerProblems(platform: Platform) {
  const linux = platform === "linux";
  return {
    missing: {
      check: "docker",
      error: "Docker isn't installed.",
      fix: linux
        ? `Install it with Docker's script, ${LINUX_INSTALL}, then run the setup again.`
        : `Install Docker Desktop (${desktopGuide(platform)}), open it, then run the setup again.`,
    },
    compose: {
      check: "docker.compose",
      error: "Docker Compose v2 (docker compose) isn't installed.",
      fix: linux
        ? `Install it with Docker's script, ${LINUX_INSTALL} (it includes Compose), or see https://docs.docker.com/compose/install/linux/. Then run the setup again.`
        : "Update Docker Desktop, which includes Compose, then run the setup again.",
    },
    composeOld: (version: string): Problem => ({
      check: "docker.compose",
      error: `Docker Compose ${version} is too old: this compose file needs ${MIN_COMPOSE} or newer.`,
      fix: linux
        ? "Update Docker (on Debian or Ubuntu with Docker's repository: sudo apt-get update && sudo apt-get install docker-compose-plugin), then run the setup again."
        : "Update Docker Desktop, then run the setup again.",
    }),
    down: {
      check: "docker.daemon",
      error: "Docker is installed but not running.",
      fix: linux
        ? "Start it with sudo systemctl start docker, then run the setup again."
        : "Open Docker Desktop and wait until it says it's running, then run the setup again.",
    },
    permission: {
      check: "docker.permission",
      error: "Your user can't use Docker (permission denied on /var/run/docker.sock).",
      fix: "Add yourself to the docker group, sudo usermod -aG docker $USER, log out and back in, then run the setup again.",
    },
  };
}

/** `docker version` failed: either the daemon is down or this user may not talk to it. */
export function diagnoseDocker(output: string, platform: Platform): Problem {
  const known = dockerProblems(platform);
  return /permission denied/i.test(output) ? known.permission : known.down;
}

/**
 * The image a registry refused, if any. Compose then also reports the other images as missing, which is a symptom,
 * so this is checked first. Docker names the image either on its own line ("Image <ref> Error … denied") or inside
 * the registry URL (".../v2/<name>/manifests/<tag>": denied); otherwise only a generic phrase says it happened.
 */
function refusedImage(output: string): string | null {
  const onItsLine = /Image (\S+) Error\b[^\n]*\b(?:denied|unauthorized)\b/i.exec(output);
  if (onItsLine?.[1]) return onItsLine[1];
  const inUrl = /https:\/\/([^/\s"]+)\/v2\/([^\s"]+)\/manifests\/([^\s"]+)"?:\s*(?:denied|unauthorized)/i.exec(output);
  if (inUrl) return `${inUrl[1]}/${inUrl[2]}:${inUrl[3]}`;
  const generic =
    /error from registry: (denied|unauthorized)|pull access denied|requested access to the resource is denied/i;
  return generic.test(output) ? "an image" : null;
}

function registryRefused(image: string): Problem {
  const host = image.split("/")[0] ?? "";
  const registry = image !== "an image" && /[.:]/.test(host) ? host : "<registry>";
  return {
    check: "image",
    error: `Docker couldn't download ${image}: the registry refused it.`,
    fix: `It may be private: sign in with docker login ${registry} (with a token that can read packages), or set ORBIT_IMAGE in .env to an image this computer can download. Then run the setup again.`,
  };
}

function portTaken(line: string, platform: Platform): Problem {
  const port = /:(\d{2,5})(?!\d)/.exec(line)?.[1] ?? "3000";
  const whoHasIt = platform === "darwin" ? `lsof -nP -iTCP:${port} -sTCP:LISTEN` : `sudo ss -ltnp 'sport = :${port}'`;
  if (port === "80" || port === "443") {
    return {
      check: "port",
      error: `Port ${port} on this machine is in use by another program, and a public domain needs ports 80 and 443.`,
      fix: `Stop that program (${whoHasIt} shows which), then run the setup again.`,
    };
  }
  return {
    check: "port",
    error: `Port ${port} on this machine is in use by another program.`,
    fix: `Set HOST_PORT to a free port in .env (HOST_PORT=3001), or stop that program (${whoHasIt} shows which), then run the setup again.`,
  };
}

/** Recognises the `docker compose` failures people run into most and says how to fix them; null for anything else. */
export function diagnoseCompose(output: string, platform: Platform): Problem | null {
  const image = refusedImage(output);
  if (image !== null) return registryRefused(image);
  const busyLine = output.split("\n").find((line) => /port is already allocated|address already in use/i.test(line));
  if (busyLine !== undefined) return portTaken(busyLine, platform);
  if (/permission denied[^\n]*docker\.sock/i.test(output)) return dockerProblems(platform).permission;
  if (/Cannot connect to the Docker daemon/i.test(output)) return dockerProblems(platform).down;
  if (/no space left on device/i.test(output)) {
    return {
      check: "disk",
      error: "This machine is out of disk space.",
      fix: "Free some space (docker system prune removes unused images), then run the setup again.",
    };
  }
  return null;
}

/** When the app refuses its settings it logs "Invalid configuration" and a list; up to five of those items are kept. */
export function diagnoseAppLogs(logs: string): Problem | null {
  const start = logs.lastIndexOf("Invalid configuration");
  if (start === -1) return null;
  const items: string[] = [];
  for (const match of logs.slice(start).matchAll(/^\s+- (.+)$/gm)) {
    if (items.length === 5) break;
    items.push((match[1] ?? "").trim());
  }
  const detail = items.length > 0 ? `: ${items.join(". ")}` : "";
  return {
    check: "app.config",
    error: `The app refused its configuration${detail}.`,
    fix: "Fix those values in .env, then run the setup again. docker compose logs orbit shows the whole message.",
  };
}
