import { expect, test } from "bun:test";
import { skyHour } from "../src/lib/welcome";

test("the Overview's sky follows the hour: dawn, day, dusk and night", () => {
  expect([4, 5, 7, 8, 16, 17, 19, 20, 23, 0].map(skyHour)).toEqual([
    "night",
    "dawn",
    "dawn",
    "day",
    "day",
    "dusk",
    "dusk",
    "night",
    "night",
    "night",
  ]);
});
