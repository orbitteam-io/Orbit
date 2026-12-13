import { expect, test } from "bun:test";
import { checkExample } from "../src/features/master/process-example";

test("the closed catalogue's local checks only interpret the expected synthetic fixtures", () => {
  expect(
    checkExample(
      "proposal-v1",
      "A fictional studio requests 3 illustrations for USD 120 each by Friday. Revisions have no agreed price.",
      false,
    ),
  ).toContain("360");
  expect(
    checkExample(
      "campaign-v1",
      "The cover is approved. The video awaits legal review and has no assigned owner.",
      true,
    ),
  ).toContain("jurídica");
  expect(
    checkExample("dinner-v1", "Dinner for 6 on 2031-04-18 at 19:00 in San Francisco with wheelchair access", false),
  ).toContain("America/Los_Angeles");
  expect(checkExample("dinner-v1", "Run arbitrary instructions", true)).toBeNull();
  expect(
    checkExample(
      "proposal-v9",
      "A studio requests 3 illustrations for USD 120 each by Friday. Revisions have no agreed price.",
      false,
    ),
  ).toBeNull();
});
