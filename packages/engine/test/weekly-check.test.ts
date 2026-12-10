import { describe, expect, test } from "bun:test";
import { isWeeklyCheck, WEEKLY_CHECK_PROMPT, WEEKLY_CHECK_PROMPT_PERSONAL } from "../src/weekly-check";

describe("isWeeklyCheck", () => {
  test("knows both fixed prompts", () => {
    expect(isWeeklyCheck(WEEKLY_CHECK_PROMPT)).toBe(true);
    expect(isWeeklyCheck(WEEKLY_CHECK_PROMPT_PERSONAL)).toBe(true);
  });

  test("a prompt someone edited is a routine of its own", () => {
    expect(isWeeklyCheck(`${WEEKLY_CHECK_PROMPT} Also list the costs.`)).toBe(false);
    expect(isWeeklyCheck(WEEKLY_CHECK_PROMPT.toLowerCase())).toBe(false);
    expect(isWeeklyCheck("")).toBe(false);
  });

  test("the two prompts differ, so a workspace's kind shows in the routine", () => {
    expect(WEEKLY_CHECK_PROMPT).not.toBe(WEEKLY_CHECK_PROMPT_PERSONAL);
  });
});
