import type { ChromeAnswer, ChromeCommand, ChromeImage } from "../protocol";

/**
 * How the extension acts in one shared tab (ADR 0277 §1). The Chromium family drives a tab through the debugger
 * protocol (`cdp.ts`, trusted input). A browser without it (Firefox, Safari) plugs in a driver of its own behind this
 * same interface, with the same page scripts (`page.ts`).
 */
export interface TabDriver {
  /** Starts driving the tab (the browser may show that it is being driven). */
  attach(tabId: number): Promise<void>;
  detach(tabId: number): Promise<void>;
  /** One command of the agent browser's set. */
  run(tabId: number, command: ChromeCommand): Promise<ChromeAnswer>;
  /** What the tab shows, as a JPEG. */
  capture(tabId: number): Promise<ChromeImage | null>;
}

/** Runs commands in order, stopping at the first failure that isn't tolerated (the server reads fewer answers then). */
export async function runBatch(driver: TabDriver, tabId: number, commands: ChromeCommand[]): Promise<ChromeAnswer[]> {
  const answers: ChromeAnswer[] = [];
  for (const command of commands) {
    const ms = Math.max(1, command.timeoutSeconds) * 1000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<ChromeAnswer>((resolve) => {
      timer = setTimeout(() => resolve({ ok: false, text: `${command.command} took over ${ms / 1000} s` }), ms);
    });
    const answer = await Promise.race([
      driver.run(tabId, command).catch((e: unknown): ChromeAnswer => ({ ok: false, text: messageOf(e) })),
      late,
    ]);
    clearTimeout(timer);
    answers.push(answer);
    if (!answer.ok && !command.tolerate) break;
  }
  return answers;
}

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);
