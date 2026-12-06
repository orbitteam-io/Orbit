/**
 * The questions a run may put, each resolved in the same order of precedence: a flag, then what .env already says,
 * then the person's answer, then the default. A dry run lists the questions instead of asking them.
 */
import {
  askableRequirements,
  type ComputerPlan,
  DEFAULT_EMAIL_API_URL,
  decideComputer,
  decideTelemetry,
  type EmailChoice,
  emailFromProblem,
  envValue,
  httpUrlProblem,
  type Network,
  type OnOff,
  type Options,
  type Requirement,
  type RequirementCheck,
  SIMPLE_MODE_WHY,
  SIMPLE_USER,
  senderAt,
  senderFor,
  smtpUrlProblem,
  TELEMETRY_TEXT,
  TS,
} from "../lib";
import { SetupError } from "./outcome";
import type { AskOptions, Ui } from "./ui";

/** A dry run's list of the questions a real run would ask; null when the run asks for real. */
export type Asked = string[] | null;

/**
 * A yes/no answer: listed with its default in a dry run, asked when someone can answer, the default otherwise.
 */
async function yesOrNo(ui: Ui, asked: Asked, listed: string, yes: boolean, ask: () => Promise<boolean>) {
  if (asked) {
    asked.push(`${listed} (${yes ? "yes" : "no"} unless you choose otherwise)`);
    return yes;
  }
  if (!ui.canAsk) return yes;
  return ask();
}

/** How people will reach the instance, when no flag says it. */
export async function chooseNetwork(ui: Ui, current: Network | null, publicUrl: string | null): Promise<Network> {
  const items: { value: Network; label: string }[] = [
    { value: "tailscale", label: "Tailscale: private HTTPS on your tailnet, no domain or open port (recommended)" },
    { value: "domain", label: "A public domain, with HTTPS on ports 80 and 443" },
    { value: "local", label: "This machine only (http://localhost)" },
  ];
  // Kept last, so piped answers 1 to 3 mean the same thing whatever .env holds.
  if (current === "proxy") items.push({ value: "proxy", label: `Keep ${publicUrl}: your own proxy or tunnel` });
  return ui.choose<Network>("How will people reach this instance?", items, current ?? "tailscale");
}

type ComputerInputs = Omit<Parameters<typeof decideComputer>[0], "answers" | "computer" | "commands"> & {
  /** In a dry run, questions are listed here and their defaults taken. */
  questions: Asked;
  entries: Record<string, string>;
};

function computerQuestion(c: ComputerInputs, yes: boolean) {
  const offer = "problem" in c.offer ? null : c.offer;
  const mac = offer?.mac === true;
  const simple = offer?.simple === true;
  const why = !mac && offer?.why ? [offer.why] : [];
  const listed = `${mac ? "this Mac" : "this machine"} as your agents' computer${
    simple ? ` (simple mode: every agent as the user ${SIMPLE_USER})` : ""
  }`;
  let prompt = "Use this machine as your agents' computer?";
  let description = [
    "Agents need a computer to work on: their own screen, a browser and a folder each. This machine can be it. Each agent gets a user of its own here, with about 0.2 GB of memory for its screen (0.6 GB more while its browser is open).",
    ...why,
  ];
  if (mac) {
    prompt = "Use this Mac as your agents' computer? They work as you, in folders of their own.";
    description = ["Agents need a computer to work on: a browser and a folder each. This Mac can be it."];
  } else if (simple) {
    prompt = "Use this machine as your agents' computer, in simple mode?";
    description = [...SIMPLE_MODE_WHY, ...why];
  }
  return { listed, ask: (ui: Ui) => ui.confirm("Agents' computer", prompt, yes, description) };
}

/** Whether this machine becomes the agents' computer, as `decideComputer` works it out (yes by default where it can). */
export async function chooseComputer(opts: Options, ui: Ui, c: ComputerInputs): Promise<ComputerPlan> {
  const answers: { on?: boolean; commands?: boolean } = {};
  for (;;) {
    const next = decideComputer({ ...c, computer: opts.computer, commands: opts.computerCommands, answers });
    if ("problem" in next) throw new SetupError(next.problem);
    if ("plan" in next) {
      Object.assign(c.entries, next.entries);
      if (next.plan.state === "skipped") ui.note(`Agents' computer: skipped. ${next.plan.why}`);
      return next.plan;
    }
    if (next.ask === "computer") {
      const question = computerQuestion(c, next.yes);
      answers.on = await yesOrNo(ui, c.questions, question.listed, next.yes, () => question.ask(ui));
      continue;
    }
    answers.commands = await yesOrNo(ui, c.questions, "whether agents may run commands on this Mac", next.yes, () =>
      ui.confirm("Commands on this Mac", "Can they run commands here too?", next.yes, [
        "Commands run as you and can reach your files.",
      ]),
    );
  }
}

/**
 * What the agents need on this machine (`checkRequirements`). What is present is reported; each missing item that the
 * computer's installer does not bring is asked about, yes by default. `--requirements` answers them all at once.
 */
export async function chooseRequirements(
  opts: Options,
  ui: Ui,
  checks: RequirementCheck[],
  asked: Asked,
): Promise<Requirement[]> {
  if (checks.length === 0) return [];
  const askable = askableRequirements(checks);
  const preset = opts.requirements;
  if (preset) return askable.filter((check) => preset.includes(check.id)).map((check) => check.id);
  const present = checks.filter((check) => check.present);
  if (present.length > 0 && !asked) {
    const names = present.map((check) => check.label.split(" (")[0]);
    ui.ok(`Already here for the agents: ${names.join(", ")}`);
  }
  const chosen: Requirement[] = [];
  for (const check of askable) {
    const install = await yesOrNo(ui, asked, `install ${check.label}`, true, () =>
      ui.confirm("For the agents", `Install ${check.label}?`, true),
    );
    if (install) chosen.push(check.id);
  }
  return chosen;
}

/** The usage statistics answer (`decideTelemetry`); asked once, after which .env keeps `TELEMETRY=on|off`. */
export async function chooseTelemetry(
  opts: Options,
  ui: Ui,
  content: string | null,
  asked: Asked,
  entries: Record<string, string>,
): Promise<{ value: OnOff; kept: boolean }> {
  let decision = decideTelemetry(opts.telemetry ? { flag: opts.telemetry, content } : { content });
  if (decision.ask) {
    const answer = await yesOrNo(ui, asked, "usage statistics", true, () =>
      ui.confirm("Usage statistics", "Send them?", true, [TELEMETRY_TEXT.join(" ")]),
    );
    decision = decideTelemetry({ content, answer });
  }
  Object.assign(entries, decision.entries);
  return { value: decision.value, kept: decision.kept };
}

/** The admin console steps shown before the auth key is asked for. */
export function tailscaleSteps(ui: Ui, hostname: string, tag: string): void {
  ui.list(
    "Tailscale",
    [
      `This server joins your tailnet as "${hostname}", at https://${hostname}.<your tailnet>.ts.net with a real certificate. Only devices in your tailnet reach it. No tailnet yet? Sign up free: ${TS.signup}`,
    ],
    "plain",
  );
  ui.list(
    "In the Tailscale admin console",
    [
      `DNS page, ${TS.dns}: if you see "Enable MagicDNS", click it. Under "HTTPS Certificates", click "Enable HTTPS" and confirm (device names go in a public certificate log).`,
      `Keys page, ${TS.keys}: click "Generate auth key". Leave Reusable and Ephemeral off, turn "Pre-approved" on if you see it, and click "Generate key". Copy the key (tskey-auth-…): it's shown once and works once.`,
    ],
    "numbered",
  );
  ui.list("Unattended, or an AI agent installing? An OAuth client secret replaces step 2", [
    `Access controls, ${TS.policy}: under "tagOwners" add "${tag}": ["autogroup:admin"], and save.`,
    `Trust credentials, ${TS.trust}: click "Credential", choose OAuth, give "Auth Keys" Write access with the tag ${tag}, and click "Generate credential".`,
    `Paste its secret (tskey-client-…) below, or pass it as --tailscale-key. The server joins as ${tag}, approved, with a key that never expires.`,
  ]);
}

/** The email choice already settled by options or by .env (`set`); null when it still has to be asked. */
export function emailPreset(opts: Options, content: string | null): EmailChoice | "set" | null {
  if (opts.email) return opts.email;
  if (opts.smtpUrl) return "smtp";
  if (opts.emailApiKey) return "api";
  if (envValue(content, "SMTP_URL") || envValue(content, "MILLIONSEND_API_KEY")) return "set";
  return null;
}

/** Email for invitations and password resets: the choice, and the .env lines it adds to `entries`. */
export async function emailEntries(
  opts: Options,
  ui: Ui,
  preset: EmailChoice | "set" | null,
  content: string | null,
  network: Network,
  domain: string | null,
  entries: Record<string, string>,
): Promise<EmailChoice | "set"> {
  let choice: EmailChoice | "set" = preset ?? "skip";
  if (preset === null && ui.canAsk) {
    choice = await ui.choose(
      "Email for invitations and password resets (optional)",
      [
        { value: "skip", label: "Skip for now: invitation links can be copied in the app" },
        { value: "smtp", label: "An SMTP server" },
        { value: "api", label: "A Resend-compatible API (MillionSend, Resend)" },
      ],
      "skip",
    );
  }
  if (choice === "skip" || choice === "set" || opts.dryRun) return choice;

  const kind = choice;
  /** A value from its flag, else asked; with nobody to ask, its absence stops the run. */
  const needed = (given: string | undefined, flag: string, question: string, o: AskOptions): Promise<string> => {
    const missing = { check: "email", error: `${question} is needed for ${kind} email.`, fix: `Pass ${flag}.` };
    if (given) return Promise.resolve(given);
    if (!ui.canAsk) throw new SetupError(missing);
    return ui.ask(question, { ...o, missing });
  };

  if (kind === "smtp") {
    entries.SMTP_URL = await needed(opts.smtpUrl, "--smtp-url", "SMTP URL (smtps://user:password@host:465)", {
      secret: true,
      validate: smtpUrlProblem,
    });
  } else {
    entries.MILLIONSEND_API_KEY = await needed(opts.emailApiKey, "--email-api-key", "API key", { secret: true });
    let url: string | null = opts.emailApiUrl ?? null;
    if (url === null && ui.canAsk) {
      url = await ui.ask("API address", { initial: DEFAULT_EMAIL_API_URL, validate: httpUrlProblem });
    }
    if (url && url !== DEFAULT_EMAIL_API_URL) entries.MILLIONSEND_API_URL = url;
  }

  // A sender already in .env is kept as written. Without one, mail would go out from ping@ the server's own host,
  // which no provider can verify for a ts.net name or localhost.
  if (!envValue(content, "EMAIL_FROM")) {
    const suggested = senderFor(network, domain);
    const given = opts.emailFrom ?? (ui.canAsk ? undefined : suggested);
    const ask: AskOptions = { placeholder: senderAt("example.com"), validate: emailFromProblem };
    if (suggested) ask.initial = suggested;
    entries.EMAIL_FROM = await needed(given, "--email-from", "Sender", ask);
  }
  return kind;
}
