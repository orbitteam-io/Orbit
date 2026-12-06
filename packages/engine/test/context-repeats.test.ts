import { expect, test } from "bun:test";
import { collapseRepeats } from "../src";

test("the same call with the same result shows once, at its latest place, with how many times", () => {
  const check = { key: "a", line: "- @tycho himetrica_list_events → [] (ok)" };
  const entries = [
    check,
    { key: "b", line: "- @tycho create_issue → Created #12 (ok)" },
    ...Array.from({ length: 11 }, () => check),
    { key: "c", line: "- @argo list_issues → 3 issues (ok)" },
  ];
  expect(collapseRepeats(entries, 12)).toEqual([
    "- @tycho create_issue → Created #12 (ok)",
    "- @tycho himetrica_list_events → [] (ok) (12 times)",
    "- @argo list_issues → 3 issues (ok)",
  ]);
  // Only the newest lines are kept.
  expect(collapseRepeats(entries, 1)).toEqual(["- @argo list_issues → 3 issues (ok)"]);
});
