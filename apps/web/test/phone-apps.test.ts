import { expect, test } from "bun:test";
import { phoneStores } from "@/lib/phone-apps";

test("both stores are offered, iPhone first", () => {
  expect(phoneStores().map((s) => s.id)).toEqual(["appStore", "googlePlay"]);
});

test("no store links to a page until its app is live there", () => {
  expect(phoneStores().map((s) => s.href)).toEqual([null, null]);
  const play = "https://play.google.com/store/apps/details?id=com.cyryxlabs.orbit.app";
  expect(phoneStores({ googlePlay: play }).map((s) => s.href)).toEqual([null, play]);
});
