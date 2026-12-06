/** Running other programs and reading files, in the forms the setup needs. */
import { spawn, spawnSync } from "node:child_process";
import type { EventEmitter } from "node:events";
import { chmodSync, closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { outputLine } from "../lib";
import { SetupError } from "./outcome";
import type { Ui } from "./ui";

export type Ran = { code: number; stdout: string; stderr: string };

/** Code -1 stands for "the program is not installed". */
const NOT_INSTALLED = -1;

/** `docker` with its output captured, blocking until it exits. */
export function docker(args: string[], timeoutMs?: number): Ran {
  const options: Parameters<typeof spawnSync>[2] = {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 32 * 1024 * 1024,
  };
  if (timeoutMs) options.timeout = timeoutMs;
  const result = spawnSync("docker", args, options);
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
    return { code: NOT_INSTALLED, stdout: "", stderr: "" };
  }
  return { code: result.status ?? 1, stdout: String(result.stdout ?? ""), stderr: String(result.stderr ?? "") };
}

/** Like `docker`, for any program, without blocking: a spinner keeps turning while a probe takes its time. */
export function exec(command: string, args: string[], timeoutMs?: number): Promise<Ran> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: string[] = [];
    const err: string[] = [];
    child.stdout?.on("data", (chunk: Buffer) => out.push(chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => err.push(chunk.toString()));
    const timer = timeoutMs ? setTimeout(() => child.kill(), timeoutMs) : null;
    const settle = (code: number) => {
      if (timer) clearTimeout(timer);
      resolve({ code, stdout: out.join(""), stderr: err.join("") });
    };
    const events = child as unknown as EventEmitter;
    events.on("error", (error: NodeJS.ErrnoException) => settle(error.code === "ENOENT" ? NOT_INSTALLED : 1));
    events.on("close", (code: number | null) => settle(code ?? 1));
  });
}

/**
 * Runs a program while showing its newest output line beneath the current wait, and keeps all of its output for a
 * diagnosis. `input`, when given, is written to its stdin.
 */
export function streamed(
  ui: Ui,
  command: string,
  args: string[],
  input?: string,
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
    let output = "";
    let unfinished = "";
    const onData = (chunk: Buffer) => {
      const text = chunk.toString();
      output += text;
      const lines = (unfinished + text).split(/\r\n|\r|\n/);
      unfinished = lines.pop() ?? "";
      for (let i = lines.length - 1; i >= 0; i--) {
        const shown = outputLine(lines[i] ?? "");
        if (shown) {
          ui.detail(shown);
          break;
        }
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.stdin?.end(input);
    const events = child as unknown as EventEmitter;
    events.on("error", (error: Error) =>
      reject(new SetupError({ check: command, error: error.message, fix: "Run the setup again." })),
    );
    events.on("close", (code: number | null) => resolve({ code, output }));
  });
}

/** The last dozen lines of a failed command, printed quietly above the failure. */
export function showTail(ui: Ui, output: string): void {
  const lines = output.trim().split("\n").slice(-12);
  for (const line of lines) {
    const shown = outputLine(line);
    if (shown) ui.note(shown);
  }
}

/** Whether a command exits 0 (within ten seconds). */
export function succeeds(command: string, args: string[]): boolean {
  return spawnSync(command, args, { stdio: "ignore", timeout: 10_000 }).status === 0;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** A file's text, or null when it cannot be read. */
export function readOrNull(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

const TAIL_BYTES = 256 * 1024;

/** A file's text from byte `offset` on, or its last 256 KiB when no offset is given; "" when it cannot be read. */
export function readFrom(file: string, offset: number | null): string {
  try {
    const size = statSync(file).size;
    const start = offset ?? Math.max(0, size - TAIL_BYTES);
    const bytes = Buffer.alloc(Math.max(0, size - start));
    const fd = openSync(file, "r");
    try {
      readSync(fd, bytes, 0, bytes.length, start);
    } finally {
      closeSync(fd);
    }
    return bytes.toString("utf8");
  } catch {
    return "";
  }
}

/** Writes a file only its owner can read, as .env is. */
export function saveSecret(file: string, content: string): void {
  try {
    writeFileSync(file, content, { mode: 0o600 });
    chmodSync(file, 0o600);
  } catch (error) {
    throw new SetupError({
      check: "env",
      error: `Can't write ${file}: ${(error as Error).message}`,
      fix: "Run the setup as the user who owns this directory and its .env (ls -l shows who).",
    });
  }
}
