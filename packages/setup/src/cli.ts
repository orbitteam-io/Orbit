/**
 * `npx @cyryx-orbit/setup`: from an empty folder to a running Orbit, on a tailnet by default. Inside the app image
 * (`docker run … Orbit setup`) there is no Docker to drive, so it prepares the folder and prints the commands that
 * finish the job. The run itself is in ./cli/*; this file parses the options and reports the outcome.
 */

import { type Result, SetupError } from "./cli/outcome";
import { run } from "./cli/run";
import { createUi } from "./cli/ui";
import {
  DEFAULT_EMAIL_API_URL,
  envName,
  GUIDE_URL,
  ISSUES_URL,
  type Problem,
  parseOptions,
  plainStep,
  REQUIREMENTS,
  SIMPLE_USER,
  senderAt,
  TYPESAFE_KEYS,
} from "./lib";
import { createTerm } from "./term";

/** The `--help` text. */
const HELP = `Orbit setup: a self-hosted Orbit with Docker, in the current directory.

Usage: npx @cyryx-orbit/setup [options]

It asks only for what it needs and fills in only what's missing, so running it again is safe.

  --network <tailscale|domain|local>  How people reach it. tailscale (the default): private HTTPS on
                                      your tailnet, no domain or open port. domain: a public domain with
                                      Caddy on ports 80 and 443. local: http://localhost on this machine.
                                      Without it, a PUBLIC_URL of your own in .env (nginx, a tunnel)
                                      stays as it is.
  --tailscale-key <key>               Auth key (tskey-auth-…) or OAuth client secret (tskey-client-…)
  --tailscale-tag <tag:name>          The tag for an OAuth client secret (default tag:orbit)
  --hostname <name>                   The server's name on the tailnet (default Orbit)
  --domain <host>                     The public domain, with --network domain
  --email <skip|smtp|api>             Email for invitations and password resets (default skip)
  --smtp-url <url>                    smtps://user:password@smtp.example.com:465
  --email-api-key <key>               Key of a Resend-compatible API (MillionSend, Resend)
  --email-api-url <url>               That API's address (default ${DEFAULT_EMAIL_API_URL})
  --email-from <sender>               "${senderAt("example.com")}"
  --computer <yes|no>                 This machine as your agents' computer. Default yes on a Mac, and
                                      on Linux as root with systemd (built with BPF_FRAMEWORK), apt-get
                                      and 4 GB of memory or more.
  --computer-commands <yes|no>        Whether agents may run commands there (default yes. On a Mac
                                      they work as you, on Linux each agent is its own user).
                                      Linux without BPF_FRAMEWORK (Ubuntu) offers simple mode instead:
                                      every agent as the user ${SIMPLE_USER}, without sudo
  --requirements <all|none|list>      What to install there for the agents when missing, without
                                      asking: ${REQUIREMENTS.join(", ")} (default: asked, yes each)
  --telemetry <on|off>                Send anonymous usage statistics to Orbit (default on)
  --gyro-key <key>                Gyro key, or an OpenRouter key (sk-or-…), optional (${TYPESAFE_KEYS})
  --no-start                          Write .env and docker-compose.yml, start nothing
  --timeout <seconds>                 How long each wait may take (default 300)
  --tailscale-status <file|->         Finish from \`tailscale status --json\` (setup inside the image)
  --dry-run                           Print the plan and change nothing
  --json                              No questions. The result as JSON on stdout, progress on stderr
  -h, --help

Every option can come from the environment too: ORBIT_SETUP_<OPTION>, like
ORBIT_SETUP_TAILSCALE_KEY=tskey-auth-… Without a terminal, answers are read one per line from
stdin, and an empty line or the end of the input takes the default.

Guide: ${GUIDE_URL}`;

const jsonWanted = (argv: string[]) =>
  argv.includes("--json") || /^(1|true|yes)$/i.test(process.env[envName("json")]?.trim() ?? "");

/** Turns anything thrown into a check and a fix, so `--json` always has an answer. */
function problemOf(error: unknown): Problem {
  if (error instanceof SetupError) return error.problem;
  return {
    check: "unexpected",
    error: (error as Error)?.message ?? String(error),
    fix: `Run it again. If it fails the same way, open an issue with this output: ${ISSUES_URL}`,
  };
}

export async function main(argv: string[], context: { image?: boolean } = {}): Promise<number> {
  const parsed = parseOptions(argv, process.env);
  if ("error" in parsed) {
    if (jsonWanted(argv)) {
      const refused = { ok: false, check: "options", error: parsed.error, fix: "Run with --help for the options." };
      process.stdout.write(`${JSON.stringify(refused, null, 2)}\n`);
    } else {
      // Drawn inside the installer's frame as well, which the setup is the one to close.
      const term = createTerm();
      term.intro("setup", false);
      term.refuse(parsed.error);
      term.stop();
    }
    return 2;
  }

  const opts = parsed.options;
  if (opts.help) {
    console.log(HELP);
    return 0;
  }
  const ui = createUi(opts);
  let result: Result;
  try {
    result = await run(opts, ui, context.image === true);
  } catch (error) {
    const problem = problemOf(error);
    ui.fail(problem);
    result = { ok: false, ...problem };
  } finally {
    ui.close();
  }
  // The setup has the last word, also inside the installer's frame, which it closes.
  if (result.ok) {
    ui.gap();
    ui.end(ui.ending);
  } else {
    ui.stop();
  }
  if (opts.json) {
    const steps = Array.isArray(result.nextSteps) ? { nextSteps: result.nextSteps.map(plainStep) } : {};
    process.stdout.write(`${JSON.stringify({ ...result, ...steps }, null, 2)}\n`);
  }
  return result.ok ? 0 : 1;
}
