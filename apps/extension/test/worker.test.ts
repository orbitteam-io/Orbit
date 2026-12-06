import { describe, expect, test } from "bun:test";
import { keyOf, modifiersOf } from "../src/driver/keys";
import { runBatch, type TabDriver } from "../src/driver/types";
import { codeOf, serverOf } from "../src/state";

const fake = (fails: string[]): TabDriver & { ran: string[] } => {
  const ran: string[] = [];
  return {
    ran,
    attach: async () => {},
    detach: async () => {},
    capture: async () => null,
    run: async (_tab, c) => {
      ran.push(c.command);
      return fails.includes(c.command) ? { ok: false, text: `${c.command} failed` } : { ok: true, data: {} };
    },
  };
};

describe("runBatch", () => {
  test("stops at the first failure that isn't tolerated", async () => {
    const d = fake(["click"]);
    const answers = await runBatch(d, 1, [
      { command: "eval", args: [], timeoutSeconds: 5, tolerate: true },
      { command: "click", args: ["@e1"], timeoutSeconds: 5 },
      { command: "snapshot", args: [], timeoutSeconds: 5 },
    ]);
    expect(d.ran).toEqual(["eval", "click"]);
    expect(answers).toHaveLength(2);
  });

  test("goes on past a tolerated failure", async () => {
    const d = fake(["eval"]);
    const answers = await runBatch(d, 1, [
      { command: "eval", args: [], timeoutSeconds: 5, tolerate: true },
      { command: "snapshot", args: [], timeoutSeconds: 5 },
    ]);
    expect(answers.map((a) => a.ok)).toEqual([false, true]);
  });
});

describe("pairing", () => {
  test("reads the code only from its own server's connected page", () => {
    const code = "a".repeat(32);
    expect(codeOf(`https://app.orbitteam.io/chrome/connected#code=${code}`, "https://app.orbitteam.io")).toBe(code);
    expect(codeOf(`https://evil.example/chrome/connected#code=${code}`, "https://app.orbitteam.io")).toBeNull();
    expect(codeOf("https://app.orbitteam.io/chrome/connected#code=short", "https://app.orbitteam.io")).toBeNull();
  });

  test("takes https servers, and http only on this computer", () => {
    expect(serverOf("app.orbitteam.io")).toBe("https://app.orbitteam.io");
    expect(serverOf("https://orbit.example.com/path/")).toBe("https://orbit.example.com");
    expect(serverOf("http://localhost:3000")).toBe("http://localhost:3000");
    expect(serverOf("http://orbit.example.com")).toBeNull();
    expect(serverOf("")).toBeNull();
  });
});

describe("keys", () => {
  test("names and combinations", () => {
    expect(keyOf("Enter")).toMatchObject({ key: "Enter", keyCode: 13, text: "\r" });
    expect(keyOf("a")).toMatchObject({ code: "KeyA", keyCode: 65, text: "a" });
    expect(modifiersOf(["Control", "Shift"])).toBe(10);
  });
});
