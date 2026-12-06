/**
 * Everything the run says and asks. With a capable terminal, questions use the arrow-key prompts of ../term; without
 * one, answers are read one line at a time from stdin, where an empty line takes the default. With `--json` all of
 * it goes to stderr, keeping stdout for the result.
 */
import { createInterface } from "node:readline";
import { type Options, type Problem, qrCode, resolveChoice, sentence } from "../lib";
import { createTerm, type ListStyle, type Spinner } from "../term";
import { SetupError } from "./outcome";

export interface AskOptions {
  /** Printed before the typed text, and before the answer once given. */
  label?: string;
  description?: string[];
  initial?: string;
  placeholder?: string;
  /** Typed without echo, and never printed afterwards. */
  secret?: boolean;
  /** When no answer comes: asked again at a terminal, or this problem when input is piped. */
  missing?: Problem;
  validate?: (value: string) => string | null;
}

export type Ui = ReturnType<typeof createUi>;

/** A piped answer that cannot be used stops the run: nobody is there to be asked again. */
function badAnswer(error: string): SetupError {
  return new SetupError({ check: "answer", error, fix: "Run with --help for the options." });
}

export function createUi(opts: Options) {
  const stream = opts.json ? process.stderr : process.stdout;
  const term = createTerm({ out: stream });
  /** Someone at a terminal, who can be asked again and waited for. */
  const interactive = !opts.json && stream.isTTY === true && process.stdin.isTTY === true;
  /** Whether questions can be drawn with arrow keys; otherwise answers are typed lines. */
  const drawn = !opts.json && term.interactive;
  const typing = () => process.stdin.isTTY === true;

  let reader: ReturnType<typeof createInterface> | undefined;
  let incoming: AsyncIterator<string> | undefined;
  /** The next line of input; at a terminal that cannot draw questions, `prompt` is printed first. */
  async function nextLine(prompt: string): Promise<string | null> {
    if (process.stdin.isTTY) stream.write(prompt);
    if (!incoming) {
      reader = createInterface({ input: process.stdin, terminal: false });
      incoming = reader[Symbol.asyncIterator]();
    }
    const step = await incoming.next();
    return step.done ? null : step.value;
  }
  /** Prints a question as text before a typed answer is read. */
  function showQuestion(title: string, lines: string[], style: ListStyle = "plain") {
    if (typing()) term.info(title, lines, style);
  }

  let spinner: Spinner | null = null;
  let spinnerLabel = "";
  /** Hands over the turning spinner (its final line belongs to the caller) and forgets it. */
  function takeSpinner(): Spinner | null {
    const taken = spinner;
    spinner = null;
    return taken;
  }

  async function typedAnswer(title: string, o: AskOptions): Promise<string> {
    showQuestion(title, o.description ?? []);
    const prompt = `${o.label ?? title}${o.initial ? ` [${o.initial}]` : ""}: `;
    for (;;) {
      const line = await nextLine(prompt);
      const answer = (line ?? "").trim() || o.initial || "";
      let problem: string | null = null;
      if (answer) problem = o.validate?.(answer) ?? null;
      else if (o.missing) problem = "an answer is needed.";
      if (problem === null) {
        term.answered(title, answer, o.label ? `${o.label}: ` : "", o.secret);
        return answer;
      }
      if (!interactive || line === null) {
        if (!answer && o.missing) throw new SetupError(o.missing);
        throw badAnswer(`${title}: ${problem}`);
      }
      term.warn(sentence(problem));
    }
  }

  async function typedChoice<T extends string>(title: string, items: { value: T; label: string }[], initial: T) {
    showQuestion(
      title,
      items.map((item) => item.label),
      "numbered",
    );
    const values = items.map((item) => item.value);
    const byDefault = String(values.indexOf(initial) + 1);
    for (;;) {
      const line = await nextLine(`Choose [${byDefault}]: `);
      const chosen = resolveChoice((line ?? "").trim() || byDefault, values);
      if (chosen) {
        term.answered(title, items[values.indexOf(chosen)]?.label ?? chosen);
        return chosen;
      }
      const problem = `type a number from 1 to ${items.length}.`;
      if (!interactive || line === null) throw badAnswer(`Choose: ${problem}`);
      term.warn(sentence(problem));
    }
  }

  async function typedYesNo(title: string, prompt: string, yes: boolean, description: string[]) {
    showQuestion(title, description);
    for (;;) {
      const line = await nextLine(`${prompt} ${yes ? "[Y/n]" : "[y/N]"} `);
      const answer = (line ?? "").trim();
      if (answer === "" || /^(y|yes|n|no)$/i.test(answer)) {
        const value = answer === "" ? yes : /^y/i.test(answer);
        term.answered(title, value ? "Yes" : "No", `${prompt} `);
        return value;
      }
      if (!interactive || line === null) throw badAnswer(`${prompt}: answer y or n.`);
      term.warn("Answer y or n.");
    }
  }

  return {
    interactive,
    /** Questions can be answered (at a terminal or by piped lines): not with --json, a dry run or a piped status. */
    canAsk: !opts.json && !opts.dryRun && opts.tailscaleStatus !== "-",
    /** Running inside the installer's frame, which already showed the folder and Docker. */
    inherited: term.inherited,
    /** The closing word after a good run: "Done", or "" when what remains is for the person to do. */
    ending: "Done",
    intro: () => term.intro("setup"),
    gap: () => term.gap(),
    end: (text: string) => term.end(text),
    stop: () => term.stop(),
    note: (text: string) => term.text(text, true),
    /** Starts a wait, or relabels the one turning (a new label drops its detail line). */
    wait(label: string, detail: string | null = null) {
      if (spinner === null) spinner = term.spin(label, detail);
      else if (label !== spinnerLabel) spinner.update(label, detail);
      else if (detail !== null) spinner.update(null, detail);
      spinnerLabel = label;
    },
    /** The newest output line of what is being waited for, under the spinner. */
    detail(line: string) {
      spinner?.update(null, line);
    },
    ok(text: string, ...detail: string[]) {
      const turning = takeSpinner();
      if (turning) turning.done(text, ...detail);
      else term.step(text, ...detail);
    },
    warn(text: string) {
      const turning = takeSpinner();
      if (turning) turning.warn(text);
      else term.warn(text);
    },
    fail(problem: Problem) {
      const turning = takeSpinner();
      if (turning) turning.fail(problem.error, problem.fix);
      else term.fail(problem.error, problem.fix);
    },
    /** A block to read or act on, set apart from what surrounds it (and above a turning spinner). */
    list(title: string, items: string[], style: ListStyle = "bullets") {
      term.gap();
      term.info(title, items, style);
      term.gap();
    },
    /** A heading for the lines that follow (commands, a QR code). */
    heading(title: string) {
      term.gap();
      term.info(title);
    },
    command: (text: string, label?: string) => term.command(text, label),
    qr(text: string) {
      // Light modules on a forced dark background read correctly on dark and light terminals alike.
      term.qr(qrCode(text).split("\n"));
    },
    /** A typed answer; empty takes `initial`. */
    async ask(title: string, o: AskOptions = {}): Promise<string> {
      term.gap();
      const answer = drawn
        ? await term.ask(title, {
            ...o,
            validate: (value: string) => {
              const problem = o.validate?.(value);
              return problem ? sentence(problem) : null;
            },
          })
        : await typedAnswer(title, o);
      term.gap();
      return answer;
    },
    async choose<T extends string>(title: string, items: { value: T; label: string }[], initial: T): Promise<T> {
      term.gap();
      const value = drawn ? await term.choose(title, items, initial) : await typedChoice(title, items, initial);
      term.gap();
      return value;
    },
    /** A yes/no question with `prompt` on the answer's line; Enter takes `yes`. */
    async confirm(title: string, prompt: string, yes: boolean, description: string[] = []): Promise<boolean> {
      term.gap();
      const value = drawn
        ? await term.confirm(title, prompt, yes, description)
        : await typedYesNo(title, prompt, yes, description);
      term.gap();
      return value;
    },
    close() {
      term.close();
      reader?.close();
    },
  };
}
