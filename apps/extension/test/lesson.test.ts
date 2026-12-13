import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "../../../packages/ui/testing/dom";
import { observeControls } from "../src/driver/lesson";
import { isControl, LESSON_MS, MAX_STEPS, skillDraft } from "../src/lesson";

setupDom();

describe("a local lesson", () => {
  const observe = (command: "start" | "read" | "stop") => observeControls(command, MAX_STEPS, LESSON_MS);
  afterEach(() => {
    observe("stop");
  });

  test("SKILL.md has Orbit's YAML frontmatter and a reviewed body, even with unusual titles", () => {
    for (const task of [
      'Relatório: "receita" #1',
      "123",
      "true",
      "任务",
      `${"a".repeat(56)} report`,
      "test\n---\nname: test",
    ]) {
      const file = skillDraft(task, "1. Check totals.", "Ask before acting.");
      const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(file ?? "");
      const parsed = Bun.YAML.parse(match?.[1] ?? "") as { name: string; description: string };
      expect(parsed.name).toMatch(/^lesson-[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(parsed.name.length).toBeLessThanOrEqual(64);
      expect(parsed).toEqual({ name: parsed.name, description: task.replace(/\s+/g, " ") });
      expect(match?.[2]?.trim()).toBe("Ask before acting.\n\n1. Check totals.");
    }
  });

  test("empty, oversized or incomplete drafts cannot be exported", () => {
    for (const [title, body] of [
      [" ", "body"],
      ["title", ""],
      ["a".repeat(161), "body"],
      ["title", "b".repeat(8001)],
      ["title", "1. Click […]"],
    ]) {
      expect(skillDraft(title ?? "", body ?? "", "Ask first.")).toBeNull();
    }
  });

  test("a page cannot simulate clicks, continue after stop, or send its own label", () => {
    expect(observe("read")).toBeNull();
    expect(observe("start")).toEqual({ steps: [], done: false });
    const button = document.createElement("button");
    button.textContent = "Secret";
    document.body.append(button);
    button.click();
    button.remove();
    expect(observe("stop")).toEqual({ steps: [], done: true });
    expect(observe("read")).toBeNull();
    expect(isControl("Secret")).toBe(false);
    expect(isControl({ kind: "button", value: "Secret" })).toBe(false);
    expect(isControl("button")).toBe(true);
  });

  test("only control types leave the page and recording is bounded", () => {
    const subscribe = spyOn(document, "addEventListener");
    let listener: EventListener;
    try {
      expect(observeControls("start", 2, LESSON_MS)).toEqual({ steps: [], done: false });
      listener = subscribe.mock.calls.find(([type]) => type === "click")?.[1] as EventListener;
    } finally {
      subscribe.mockRestore();
    }
    const container = document.createElement("div");
    container.innerHTML =
      '<input type="password" value="password" role="button"><textarea role="button">private</textarea><button>Secret</button><a href="/secret">Secret link</a>';
    for (const target of container.children) listener({ isTrusted: true, target } as unknown as MouseEvent);
    expect(observe("read")).toEqual({ steps: ["button", "link"], done: true });
    expect(observe("read")).toBeNull();
  });

  test("hiding the page or losing the heartbeat ends recording", () => {
    observe("start");
    window.dispatchEvent(new Event("pagehide"));
    expect(observe("read")?.done).toBe(true);
    observe("start");
    const now = spyOn(Date, "now").mockReturnValue(Date.now() + 4000);
    try {
      expect(observe("read")?.done).toBe(true);
    } finally {
      now.mockRestore();
    }
    expect(observeControls("start", MAX_STEPS, 0)?.done).toBe(true);
  });
});
