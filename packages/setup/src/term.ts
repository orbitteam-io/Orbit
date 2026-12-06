/**
 * The look every Orbit command line shares: the logo, a frame down the left with a mark per step, waits that turn and
 * questions answered with the keyboard. The setup draws with it, so does the runner (`@cyryx-orbit/setup/src/term`),
 * and the installers draw the same marks in POSIX sh (term-sh.ts).
 *
 * It fits whatever shows it. NO_COLOR, FORCE_COLOR=0 or TERM=dumb leave out color (the depth is the output's own
 * `getColorDepth`: 16, 256 or 24-bit). A font without the marks (the Linux console, Windows' old console) gets them in
 * ASCII and no logo. An output that isn't a terminal (a log, a pipe, --json's stderr in a file) gets the marks alone:
 * no frame, no logo, nothing that moves.
 */
import { emitKeypressEvents } from "node:readline";
import { type Depth, unicodeTerminal } from "./look/caps";
import { clip, elapsed, rowsOfAll, visible, wrap } from "./look/columns";
import { ASCII_GLYPHS, type Glyphs, UNICODE_GLYPHS } from "./look/glyphs";
import { LOGO_WIDTH, logoLines } from "./look/logo";
import { type Paint, stylesFor } from "./look/style";

export { type Depth, unicodeTerminal } from "./look/caps";
export { elapsed, rowsOf, visible, wrap } from "./look/columns";
export { LOGO_MARK, LOGO_WIDTH, logoLines } from "./look/logo";

/** Where the frame is written: a terminal, or a log or a pipe. */
interface Out {
  write(text: string): unknown;
  isTTY?: boolean;
  columns?: number;
  getColorDepth?(): number;
}

/** A key as readline decodes it. */
interface Key {
  name?: string;
  ctrl?: boolean;
  sequence?: string;
}

type KeyListener = (text: string | undefined, key: Key | undefined) => void;

/** Where keys come from. */
interface In {
  isTTY?: boolean;
  setRawMode?(raw: boolean): unknown;
  on(event: "keypress", fn: KeyListener): unknown;
  on(event: "data", fn: (data: Buffer) => void): unknown;
  off(event: "keypress", fn: KeyListener): unknown;
  off(event: "data", fn: (data: Buffer) => void): unknown;
  resume(): unknown;
  pause(): unknown;
}

export interface TermOptions {
  out?: Out;
  /** Where a refusal goes when `out` isn't a terminal (default stderr). */
  err?: Out;
  input?: In;
  env?: Record<string, string | undefined>;
  platform?: string;
  /** Overrides, for tests. */
  depth?: Depth;
  unicode?: boolean;
  columns?: number;
  /** The program that started this one opened the frame (default: ORBIT_FRAME=1 in `env`): no logo, no ┌. */
  inherited?: boolean;
  now?: () => number;
  every?: (ms: number, tick: () => void) => () => void;
  /** Ctrl-C at a question or during a spinner, once the terminal is restored. */
  canceled?: () => never;
}

export interface Spinner {
  /** A new label, or a new line under it (a command's latest output; null clears it). */
  update(label: string | null, detail?: string | null): void;
  /** Done: the line becomes ◇ and `text`. */
  done(text: string, ...detail: string[]): void;
  /** Not done, but it goes on: ▲. */
  warn(text: string, ...detail: string[]): void;
  /** Failed: ■ (the error, then its fix). */
  fail(error: string, fix?: string): void;
}

export interface AskOptions {
  /** Shown before what's typed, and dim before the answer once answered. */
  label?: string;
  description?: string[];
  /** Taken on an empty Enter. */
  initial?: string;
  /** Dim in the empty field. */
  placeholder?: string;
  /** Typed as ▪, answered as a row of ▪ of one fixed length. */
  secret?: boolean;
  /** A problem with the answer (shown under it), or null. */
  validate?: (value: string) => string | null;
}

export type Term = ReturnType<typeof createTerm>;
export type ListStyle = "numbered" | "bullets" | "plain";

/** How often a wait turns. */
const SPIN_MS = 80;
/** A wait shows its time from this many seconds on. */
const SHOW_TIME_AFTER_S = 3;
/** A secret answer leaves this many marks, whatever its length. */
const SECRET_MARKS = 8;
/** The widest a terminal's frame is drawn, and the narrowest. */
const MAX_WIDTH = 80;
const MIN_WIDTH = 20;

const MOVE_UP_AND_CLEAR = (rows: number) => (rows > 0 ? `\x1b[${rows}A\r\x1b[J` : "");
const HIDE_CURSOR = "\x1b[?25l";
const SHOW_CURSOR = "\x1b[?25h";
const ETX = 3;

const isEnter = (key: Key) => key.name === "return" || key.name === "enter";
const asLines = (lines: readonly string[]) => lines.map((line) => `${line}\n`).join("");

/**
 * What stays on the screen below everything said: a wait that turns, redrawn in place. Whatever is said meanwhile is
 * written above it, and it is drawn again under.
 */
interface Live {
  rows: number;
  draw(): string;
}

/** The program's frame on `out`: what is said, a live wait under it, and the gap between parts. */
function createScreen(out: Out, columns: () => number) {
  let live: Live | null = null;
  /** The last line out is a gap (the intro's, or the parent's when the frame is inherited). */
  let afterGap = true;
  const write = (text: string) => out.write(text);
  return {
    write,
    rows: (lines: readonly string[]) => rowsOfAll(lines, columns()),
    get live() {
      return live;
    },
    set live(next: Live | null) {
      live = next;
    },
    get afterGap() {
      return afterGap;
    },
    set afterGap(on: boolean) {
      afterGap = on;
    },
    /** Lines said above the live wait, if one is showing. */
    say(lines: readonly string[]) {
      if (lines.length === 0) return;
      afterGap = false;
      if (live) write(MOVE_UP_AND_CLEAR(live.rows) + asLines(lines) + live.draw());
      else write(asLines(lines));
    },
  };
}

/**
 * The keyboard and the cursor: raw keys while a question or a wait holds the terminal, the cursor hidden meanwhile and
 * given back on any exit.
 */
function createKeyboard(input: In, out: Out, canTakeKeys: boolean) {
  let raw = false;
  let cursorHidden = false;
  const setRaw = (on: boolean) => {
    if (!canTakeKeys || raw === on) return;
    raw = on;
    input.setRawMode?.(on);
    if (on) input.resume();
    else input.pause();
  };
  /** The terminal as it was found. Also run at exit, so an uncaught error never leaves it raw. */
  const giveBack = () => {
    setRaw(false);
    if (cursorHidden) out.write(SHOW_CURSOR);
    cursorHidden = false;
  };
  return {
    setRaw,
    hideCursor() {
      if (!canTakeKeys || cursorHidden) return;
      cursorHidden = true;
      out.write(HIDE_CURSOR);
      process.once("exit", giveBack);
    },
    showCursor() {
      if (!cursorHidden) return;
      process.off("exit", giveBack);
      giveBack();
    },
  };
}

export function createTerm(o: TermOptions = {}) {
  const out = o.out ?? process.stdout;
  const err = o.err ?? process.stderr;
  const input = o.input ?? (process.stdin as unknown as In);
  const env = o.env ?? process.env;

  const tty = out.isTTY === true && env.TERM !== "dumb";
  const depth: Depth = o.depth ?? (tty ? ((out.getColorDepth?.() ?? 1) as Depth) : 1);
  const unicode = o.unicode ?? unicodeTerminal(env, o.platform ?? process.platform);
  const glyph: Glyphs = unicode ? UNICODE_GLYPHS : ASCII_GLYPHS;
  const terminalColumns = () => o.columns ?? (out.columns || MAX_WIDTH);
  // A terminal gets lines wrapped at its width (80 at most); a log keeps each line whole, for grep.
  const width = tty ? Math.max(MIN_WIDTH, Math.min(terminalColumns(), MAX_WIDTH)) : Number.POSITIVE_INFINITY;
  /** Room for text beside a mark or the frame's line. */
  const room = width - 3;
  const now = o.now ?? Date.now;
  const every =
    o.every ??
    ((ms: number, tick: () => void) => {
      const timer = setInterval(tick, ms);
      return () => clearInterval(timer);
    });
  const takesKeys = tty && input.isTTY === true && typeof input.setRawMode === "function";
  const inherited = o.inherited ?? env.ORBIT_FRAME === "1";

  const { bold, dim, accent, green, yellow, red, links, badge } = stylesFor(depth);
  const screen = createScreen(out, terminalColumns);
  const keyboard = createKeyboard(input, out, takesKeys);

  // ── Layout ────────────────────────────────────────────────────────────────

  /** The frame's line in `paint`, or a space where there is no frame (a log keeps the marks only). */
  const rule = (paint: Paint = dim) => (tty ? paint(glyph.bar) : " ");
  /** A line: what leads it (a mark or the frame's line), two spaces, its text. */
  const row = (lead: string, text: string) => `${lead}  ${text}`.trimEnd();
  /** `text` wrapped, `first` leading its first line and `next` the others. */
  const hanging = (text: string, first: string, next: string, paint: Paint = (t) => t) =>
    wrap(text, room).map((line, i) => row(i === 0 ? first : next, paint(line)));

  /** A mark and its text, then quieter lines after it, all under the frame's line. */
  const marked = (mark: string, text: string, after: readonly string[] = [], line: Paint = dim) => [
    ...hanging(text, mark, rule(line), links),
    ...after.flatMap((extra) => wrap(extra, room).map((l) => row(rule(line), dim(links(l))))),
  ];

  /**
   * A list's lines: numbered (1.), bulleted (·) or plain, each item's wrap hanging under its own text. A part of an item
   * that starts with "$ " is a command to copy: a line of its own, never wrapped, without the "$ ".
   */
  function listLines(list: readonly string[], style: ListStyle): string[] {
    return list.flatMap((item, index) => {
      const lead = style === "numbered" ? `${index + 1}. ` : style === "bullets" ? `${glyph.bullet} ` : "";
      const indent = " ".repeat(lead.length);
      const lines: string[] = [];
      for (const part of item.split("\n")) {
        if (part.startsWith("$ ")) {
          lines.push(`${rule()}  ${lines.length === 0 ? lead : `${indent}  `}${accent(part.slice(2))}`);
          continue;
        }
        for (const line of wrap(part, room - lead.length))
          lines.push(row(rule(), `${lines.length === 0 ? lead : indent}${links(line)}`));
      }
      return lines;
    });
  }

  // ── Stopping what holds the terminal ─────────────────────────────────────

  /** Stops the wait that is turning, if one is: set by each wait while it turns. */
  let stopLive = () => {};

  /**
   * Ctrl-C while keys are raw (a question, a wait): the terminal back as it was, then the interrupt a terminal would
   * have sent, to the whole process group, so an installer that started this one stops with it.
   */
  const cancel = (): never => {
    stopLive();
    keyboard.showCursor();
    keyboard.setRaw(false);
    screen.say([row(red(glyph.fail), "Canceled"), ...(tty ? [dim(glyph.end)] : [])]);
    if (o.canceled) return o.canceled();
    if (process.platform !== "win32") process.kill(0, "SIGINT");
    process.exit(130);
  };

  // ── Questions ─────────────────────────────────────────────────────────────

  /** A waiting question's title (◆, bold) and its description (dim), on the accent's line. */
  const questionHead = (title: string, description: readonly string[]) => [
    ...hanging(title, accent(glyph.ask), rule(accent), bold),
    ...description.flatMap((d) => wrap(d, room).map((l) => row(rule(accent), dim(links(l))))),
  ];

  /**
   * Takes keys until `onKey` settles an answer: the question drawn by `draw` after every key, erased once answered.
   * Ctrl-C cancels.
   */
  function takeAnswer<T>(
    draw: () => string[],
    onKey: (key: Key, settle: (answer: T) => void, typed: string | undefined) => void,
  ): Promise<T> {
    stopLive();
    return new Promise<T>((resolve) => {
      let shownRows = 0;
      const redraw = () => {
        const lines = draw();
        screen.write(MOVE_UP_AND_CLEAR(shownRows) + asLines(lines));
        shownRows = screen.rows(lines);
      };
      const listener = (typed: string | undefined, key: Key = {}) => {
        if (key.ctrl && key.name === "c") {
          input.off("keypress", listener);
          screen.write(MOVE_UP_AND_CLEAR(shownRows));
          cancel();
        }
        let settled: { answer: T } | undefined;
        onKey(key, (answer) => (settled = { answer }), typed);
        if (settled === undefined) return redraw();
        input.off("keypress", listener);
        keyboard.setRaw(false);
        screen.write(MOVE_UP_AND_CLEAR(shownRows));
        keyboard.showCursor();
        resolve(settled.answer);
      };
      emitKeypressEvents(input as unknown as NodeJS.ReadableStream);
      keyboard.hideCursor();
      keyboard.setRaw(true);
      input.on("keypress", listener);
      redraw();
    });
  }

  // ── Waits ─────────────────────────────────────────────────────────────────

  /** A wait on a terminal: it turns every `SPIN_MS`, under whatever is said meanwhile, until `stop`. */
  function turnLive(lines: (frame: number) => string[]): () => void {
    let frame = 0;
    const live: Live = {
      rows: 0,
      draw() {
        const next = lines(frame);
        live.rows = screen.rows(next);
        return asLines(next);
      },
    };
    const redraw = () => screen.write(MOVE_UP_AND_CLEAR(live.rows) + live.draw());
    // Hidden only while keys are raw, so Ctrl-C comes to `cancel`, which shows it again.
    keyboard.hideCursor();
    keyboard.setRaw(true);
    const onBytes = (data: Buffer) => {
      if (data.includes(ETX)) cancel();
    };
    if (takesKeys) input.on("data", onBytes);
    const stopTicking = every(SPIN_MS, () => {
      frame += 1;
      redraw();
    });
    screen.live = live;
    redraw();
    const stop = () => {
      stopTicking();
      if (takesKeys) input.off("data", onBytes);
      keyboard.setRaw(false);
      if (screen.live === live) {
        screen.write(MOVE_UP_AND_CLEAR(live.rows));
        screen.live = null;
      }
      keyboard.showCursor();
      stopLive = () => {};
    };
    stopLive = stop;
    return stop;
  }

  const term = {
    depth,
    unicode,
    width,
    tty,
    /** Questions take keys here; otherwise the caller reads lines (piped answers) and shows them with `answered`. */
    interactive: takesKeys,
    inherited,
    marks: glyph,
    accent,
    bold,
    dim,

    /** The logo where it fits, then ┌ and the badge; nothing when the frame is the parent's. */
    intro(title: string, logo = true) {
      if (inherited) return;
      if (!tty) return screen.say([`Orbit ${title}`]);
      if (logo && unicode && width >= LOGO_WIDTH + 1) screen.say(["", ...logoLines(depth), ""]);
      screen.say([...hanging(`${badge} ${title}`, dim(glyph.start), rule()), rule()]);
      screen.afterGap = true;
    },
    /** An empty line on the frame, never two in a row. */
    gap() {
      if (screen.afterGap) return;
      screen.say([tty ? rule() : ""]);
      screen.afterGap = true;
    },
    /** Prose under the frame (wrapped; addresses in the accent color). */
    text: (text: string, faint = false) =>
      screen.say(wrap(text, room).map((l) => row(rule(), faint ? dim(links(l)) : links(l)))),
    /** A command or a link to copy, on a line of its own, never wrapped (`label` quiet before it). */
    command: (text: string, label?: string) =>
      screen.say([`${rule()}    ${label ? `${dim(label)}  ` : ""}${accent(text)}`]),
    /** ◇ Something done or checked. */
    step: (text: string, ...rest: string[]) => screen.say(marked(green(glyph.done), text, rest)),
    /** ● Something to read or do: a title and its lines. */
    info(title: string, list: string[] = [], style: ListStyle = "plain") {
      screen.say([...hanging(title, accent(glyph.info), rule(), (l) => bold(links(l))), ...listLines(list, style)]);
    },
    /** ▲ Not what was hoped, but it goes on. */
    warn: (text: string, ...rest: string[]) => screen.say(marked(yellow(glyph.warn), text, rest)),
    /** ○ Left out (a check that couldn't run here), quiet. */
    skipped: (text: string) => screen.say(hanging(text, dim(glyph.skip), rule(), dim)),
    /** Lines kept as they are (a log, JSON), quiet, under the frame. */
    quiet: (lines: string[]) => screen.say(lines.map((l) => row(rule(), dim(l)))),
    /** ■ It failed: what, then how to fix it. */
    fail: (error: string, fix?: string) =>
      screen.say([
        ...hanging(error, red(glyph.fail), rule(), bold),
        ...(fix ? wrap(fix, room).map((l) => row(rule(), links(l))) : []),
      ]),
    /**
     * ■ Why the command stops, in place of a wait that was turning. Without a terminal it goes to stderr, as the
     * installers' refusals do: a provisioner reads why there, on its last line.
     */
    refuse(error: string) {
      stopLive();
      if (tty) term.fail(error);
      else err.write(`${row(glyph.fail, error)}\n`);
    },
    /** └ The end of the frame, its text wrapped beside it (a log gets the text alone). */
    end(text = "") {
      if (!tty) return screen.say(text ? [text] : []);
      screen.say(hanging(text, dim(glyph.end), " "));
    },
    /**
     * └ Stopped, after a failure. A log ends on the failure itself, so whatever reads its last line for the reason
     * (the setup reading the runner's installer, a provisioner) finds it there.
     */
    stop() {
      if (tty) term.end("Stopped");
    },
    /** A QR code's lines (light modules drawn): forced light on dark, so phones read it on any theme. */
    qr: (lines: string[]) => screen.say(lines.map((l) => `${rule()}  ${depth > 1 ? `\x1b[97;40m${l}\x1b[0m` : l}`)),

    /** ◒ A wait: it turns on a terminal, with its time once past 3 s and `detail` (dim) under it. */
    spin(label: string, detail: string | null = null): Spinner {
      stopLive();
      const startedAt = now();
      /** One line each, cut to the terminal's columns, so a redraw erases exactly what it drew. */
      const lines = (frame: number) => {
        const seconds = Math.floor((now() - startedAt) / 1000);
        const time = seconds >= SHOW_TIME_AFTER_S ? `  ${elapsed(seconds)}` : "";
        const mark = accent(glyph.spin[frame % glyph.spin.length] as string);
        const head = `${mark}  ${clip(label, width - 4 - time.length, glyph.more)}${dim(time)}`;
        return detail ? [head, `${rule()}  ${dim(clip(detail, width - 4, glyph.more))}`] : [head];
      };
      let stop = () => {};
      if (tty) stop = turnLive(lines);
      else screen.say([row(glyph.spin[0] as string, label)]);
      const settle = (mark: string, text: string, rest: string[]) => {
        stop();
        screen.say(marked(mark, text, rest.filter(Boolean)));
      };
      return {
        update(nextLabel, nextDetail) {
          if (nextLabel !== null) label = nextLabel;
          if (nextDetail !== undefined) detail = nextDetail;
          const live = screen.live;
          if (live) screen.write(MOVE_UP_AND_CLEAR(live.rows) + live.draw());
        },
        done: (text, ...rest) => settle(green(glyph.done), text, rest),
        warn: (text, ...rest) => settle(yellow(glyph.warn), text, rest),
        fail(error, fix) {
          stop();
          term.fail(error, fix);
        },
      };
    },

    /** Stops a wait that is still turning and gives the terminal back (the end of a program). */
    close() {
      stopLive();
      keyboard.showCursor();
      keyboard.setRaw(false);
    },

    /**
     * The lines a question leaves once answered: ◇ its title, then the answer (dim, or dim `prefix` and the answer). A
     * secret answer leaves the same row of marks whatever it was: this output is kept in logs, so none of its
     * characters and not its length may show.
     */
    answered(title: string, answer: string, prefix?: string, secret = false) {
      const shown = `${prefix ?? ""}${secret ? glyph.mask.repeat(SECRET_MARKS) : answer}`;
      const prefixLength = [...(prefix ?? "")].length;
      let consumed = 0;
      const lines = wrap(shown, room).map((line) => {
        const chars = [...line];
        // The part of this line still in the prefix (wrap drops one space at each break). With no prefix, all of it.
        const quietUpTo =
          prefix === undefined ? chars.length : Math.max(0, Math.min(chars.length, prefixLength - consumed));
        consumed += chars.length + 1;
        return row(rule(), dim(chars.slice(0, quietUpTo).join("")) + chars.slice(quietUpTo).join(""));
      });
      screen.say([...marked(green(glyph.done), title), ...lines]);
    },

    /** ◆ One of `options`: ↑/↓ (or j/k, Tab, its number) and Enter. */
    async choose<T extends string>(
      title: string,
      options: { value: T; label: string }[],
      initial: T,
      description: string[] = [],
    ): Promise<T> {
      const count = options.length;
      let selected = Math.max(
        0,
        options.findIndex((option) => option.value === initial),
      );
      const optionLines = (label: string, index: number) =>
        wrap(label, width - 5).map((line, j) => {
          const here = index === selected;
          if (j > 0) return row(rule(accent), `  ${here ? line : dim(line)}`);
          return row(rule(accent), here ? `${accent(glyph.on)} ${line}` : dim(`${glyph.off} ${line}`));
        });
      const draw = () => [
        ...questionHead(title, description),
        ...options.flatMap((option, index) => optionLines(option.label, index)),
        accent(glyph.end),
      ];
      const value = await takeAnswer<T>(draw, (key, settle) => {
        const digit = Number(key.sequence);
        if (key.name === "up" || key.name === "k") selected = (selected + count - 1) % count;
        else if (key.name === "down" || key.name === "j" || key.name === "tab") selected = (selected + 1) % count;
        else if (Number.isInteger(digit) && digit >= 1 && digit <= count) selected = digit - 1;
        else if (isEnter(key)) settle(options[selected]?.value as T);
      });
      term.answered(title, options.find((option) => option.value === value)?.label ?? value);
      return value;
    },

    /** ◆ Yes or no: ←/→ (or h/l, Tab, y, n) and Enter; `question` sits on the line of the choice. */
    async confirm(title: string, question: string, yes: boolean, description: string[] = []): Promise<boolean> {
      let choice = yes;
      const toggle = () => {
        const yesPart = choice ? `${accent(glyph.on)} Yes` : dim(`${glyph.off} Yes`);
        const noPart = choice ? dim(`${glyph.off} No`) : `${accent(glyph.on)} No`;
        return `${yesPart} ${dim("/")} ${noPart}`;
      };
      const draw = () => {
        const words = wrap(question, room - 16);
        const last = words.length - 1;
        return [
          ...questionHead(title, description),
          ...words.map((line, i) => row(rule(accent), i < last ? line : `${line}  ${toggle()}`)),
          accent(glyph.end),
        ];
      };
      // y and n choose and Enter answers: a "y" typed with its Enter, as at a [Y/n] prompt, answers this question only.
      const answer = await takeAnswer<boolean>(draw, (key, settle) => {
        const name = key.name ?? "";
        if (name === "left" || name === "right" || name === "h" || name === "l" || name === "tab") choice = !choice;
        else if (name === "y") choice = true;
        else if (name === "n") choice = false;
        else if (isEnter(key)) settle(choice);
      });
      term.answered(title, answer ? "Yes" : "No", `${question} `);
      return answer;
    },

    /** ◆ A typed answer: letters, Backspace, Ctrl-U and Enter; a problem shows under it until it's fixed. */
    async ask(title: string, a: AskOptions = {}): Promise<string> {
      let typed = "";
      let problem: string | null = null;
      const label = a.label ? `${a.label}: ` : "";
      // What's typed stays on one line, so the question redraws in place: a long answer shows its end.
      const fieldRoom = room - visible(label) - 2;
      const caret = depth > 1 ? "\x1b[7m \x1b[27m" : "_";
      const draw = () => {
        const shown = clip(a.secret ? glyph.mask.repeat([...typed].length) : typed, fieldRoom, glyph.more, true);
        const hint = typed ? "" : dim(a.placeholder ?? a.initial ?? "");
        const under = problem
          ? wrap(problem, room).map((l, i) => row(i === 0 ? yellow(glyph.end) : " ", yellow(l)))
          : [accent(glyph.end)];
        return [
          ...questionHead(title, a.description ?? []),
          row(rule(accent), `${label}${shown}${caret}${hint}`),
          ...under,
        ];
      };
      const answer = await takeAnswer<string>(draw, (key, settle, text) => {
        if (isEnter(key)) {
          const value = typed.trim() || a.initial || "";
          problem = value ? (a.validate?.(value) ?? null) : "An answer is needed.";
          if (!problem) settle(value);
        } else if (key.name === "backspace") typed = [...typed].slice(0, -1).join("");
        else if (key.ctrl && key.name === "u") typed = "";
        else if (text && !key.ctrl && text >= " ") typed += text;
      });
      term.answered(title, answer, label, a.secret);
      return answer;
    },
  };
  return term;
}
