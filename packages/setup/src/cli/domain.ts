/**
 * Bringing the instance up on a public domain. The first start stays private until the owner's account exists, so
 * nobody else can claim the instance; then Caddy serves the domain with its own certificate.
 */
import { envValue, type Options, type Problem, privateStart, sshTarget, upsertEnv, withNetworkProfile } from "../lib";
import { composeUp, STARTING, waitForApp } from "./compose";
import { finish } from "./finish";
import { type Choices, type Env, type Result, results, SetupError } from "./outcome";
import { sleep } from "./processes";
import type { Ui } from "./ui";

/** Why the domain did not answer in time, judged from the last failure seen. */
function domainProblemFrom(domain: string, url: string, failure: unknown): Problem {
  if (/ENOTFOUND|EAI_AGAIN/.test(String(failure))) {
    return {
      check: "domain.dns",
      error: `${domain} doesn't resolve to an address yet.`,
      fix: "Add a DNS A record for it pointing at this server's public IP (AAAA for IPv6), wait a few minutes, then run the setup again.",
    };
  }
  return {
    check: "domain.https",
    error: `${url} doesn't answer yet (${String(failure)}).`,
    fix: "Ports 80 and 443 must be open to the internet, and the DNS record must point here. To see why the certificate failed, run docker compose logs caddy. Then run the setup again.",
  };
}

/**
 * Starts privately on localhost and waits for the owner's account (or, without a terminal, stops with the steps to
 * create it), then turns the domain on. Returns a result only when the run ends early waiting for the owner.
 */
async function goLiveAfterOwner(
  opts: Options,
  ui: Ui,
  domain: string,
  env: Env,
  choices: Choices,
): Promise<Result | null> {
  const url = `https://${domain}`;
  const port = envValue(env.read(), "HOST_PORT") || "3000";
  const { steps } = privateStart({ domain, port, ssh: sshTarget(process.env) });
  ui.wait("Starting Orbit privately first (docker compose up -d)", STARTING.detail);
  await composeUp(ui);
  const app = await waitForApp(opts.timeout);
  ui.ok(`Orbit ${app.health.version ?? ""} is up, on this server only`);
  if (app.firstRun) {
    if (!ui.interactive) {
      const again =
        choices.computer.state === "on"
          ? `Run the setup again: it turns on HTTPS for ${domain} and makes this machine the agents' computer.`
          : `Run the setup again: it turns on HTTPS for ${domain}.`;
      const next = [...steps, again];
      ui.list("Next", next, "numbered");
      ui.ending = "";
      return {
        ok: true,
        network: "domain",
        stage: "owner",
        url: `http://localhost:${port}`,
        ...results(choices),
        nextSteps: next,
      };
    }
    ui.list(`Create your account before ${domain} goes live`, steps, "numbered");
    // A person has to open a tunnel and sign up, which takes longer than any service needs to start.
    const minutes = Math.max(30, Math.ceil(opts.timeout / 60));
    ui.wait(`Waiting for the account (up to ${minutes} minutes)`);
    await waitForApp(minutes * 60, (a) => !a.firstRun, {
      check: "domain.owner",
      error: `No account was created within ${minutes} minutes.`,
      fix: `Create it through the tunnel (the steps above), then run the setup again: it turns on HTTPS for ${domain}.`,
    });
    ui.ok("Account created");
  }
  env.save(upsertEnv(withNetworkProfile(env.read() ?? "", "https"), { PUBLIC_URL: url }));
  ui.ok(`.env: PUBLIC_URL=${url}, https in COMPOSE_PROFILES`);
  return null;
}

/** Polls the domain's own /api/health over HTTPS until it answers, or reports why it never did. */
async function waitForDomain(opts: Options, domain: string, url: string): Promise<void> {
  const deadline = Date.now() + opts.timeout * 1000;
  for (;;) {
    let failure: unknown;
    try {
      const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(10_000) });
      if (response.ok) return;
      failure = `HTTP ${response.status}`;
    } catch (error) {
      failure = (error as { cause?: unknown }).cause ?? error;
    }
    if (Date.now() > deadline) throw new SetupError(domainProblemFrom(domain, url, failure));
    await sleep(3000);
  }
}

export async function startDomain(opts: Options, ui: Ui, domain: string, env: Env, choices: Choices): Promise<Result> {
  const url = `https://${domain}`;
  if (envValue(env.read(), "PUBLIC_URL") !== url) {
    const early = await goLiveAfterOwner(opts, ui, domain, env, choices);
    if (early) return early;
  }
  ui.wait(`Waiting for ${url} (Caddy gets its certificate)`);
  await composeUp(ui);
  const app = await waitForApp(opts.timeout);
  await waitForDomain(opts, domain, url);
  ui.ok(`${url} answers with a valid certificate`);
  return finish(ui, "domain", url, app, null, choices);
}
