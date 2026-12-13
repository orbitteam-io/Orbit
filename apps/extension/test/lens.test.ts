import { expect, test } from "bun:test";
import { setupDom } from "../../../packages/ui/testing/dom";
import { matchesLensRecipient, selectedText } from "../src/lens-panel";

setupDom();
const paired = { server: "https://app.orbitteam.io", org: { id: "org01", name: "Demo" }, linkId: "link" };
const ready = { t: "orbit.lens.take", orgId: "org01", links: ["link"] };
test("An unrelated tab, workspace, personal link or lookalike host cannot take the selection", () => {
  const url = "https://app.orbitteam.io/org/org01/pilot";
  expect(matchesLensRecipient(ready, url.replace("pilot", "home"), paired)).toBe(false);
  expect(matchesLensRecipient(ready, url, paired)).toBe(true);
  expect(matchesLensRecipient({ ...ready, links: ["other"] }, url, paired)).toBe(false);
  expect(matchesLensRecipient({ ...ready, orgId: "org02" }, url, paired)).toBe(false);
  expect(matchesLensRecipient(ready, url.replace("org01", "org02"), paired)).toBe(false);
  expect(matchesLensRecipient(ready, url.replace(".io/", ".io.example/"), paired)).toBe(false);
  expect(matchesLensRecipient(ready, url, { ...paired, linkId: undefined })).toBe(false);
});
test("Selection is text only. Sibling text and editable values never become observations", () => {
  const host = document.createElement("div");
  host.innerHTML = '<span>SECRET</span><p>Allowed</p><input type="password" value="secret"/>';
  document.body.append(host);
  const range = document.createRange();
  range.selectNodeContents(host.querySelector("p")!);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  expect(selectedText()).toBe("Allowed");
  host.querySelector("input")!.focus();
  expect(selectedText()).toBeNull();
  selection.removeAllRanges();
  host.remove();
});
