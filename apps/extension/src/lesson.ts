/** Local teaching has no representation on the server's browser protocol. */
export const LESSON_PORT = "orbit-lesson:";
export const MAX_STEPS = 40;
export const LESSON_MS = 10 * 60_000;
export const controls = ["button", "link", "menu", "option", "toggle", "tab"] as const;
export type Control = (typeof controls)[number];

export function isControl(value: unknown): value is Control {
  return typeof value === "string" && controls.some((control) => control === value);
}

export interface LessonUpdate {
  steps: Control[];
  status: "recording" | "review" | "failed";
}

export function skillDraft(task: string, steps: string, safety: string): string | null {
  const description = task.trim().replace(/\s+/g, " ");
  const body = steps.trim();
  if (!description || !body || body.includes("[…]") || description.length > 160 || body.length > 8000) return null;
  const name =
    description
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 57)
      .replace(/^-|-$/g, "") || "browser-task";
  return [
    "---",
    `name: lesson-${name}`,
    `description: ${JSON.stringify(description)}`,
    "---",
    "",
    safety,
    "",
    body,
    "",
  ].join("\n");
}
