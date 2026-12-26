import { expect, test } from "bun:test";
import { matchesSavedRequest } from "../src/saved-request";

const request = {
  requestedForUserId: "owner",
  orgId: "workspace",
  targetKind: "env",
  name: "QA_INPUT",
  codeDigits: null,
  site: null,
  username: null,
};
const item = {
  ownerUserId: "owner",
  orgId: "workspace",
  kind: "key",
  keyName: "QA_INPUT",
  missing: false,
  connectionId: null,
  hasValue: true,
  username: null,
  website: null,
};

test("only the owner's saved key in this workspace can answer its matching environment request", () => {
  expect(matchesSavedRequest(request, item)).toBe(true);
  for (const change of [
    { ownerUserId: null },
    { ownerUserId: "other" },
    { orgId: "other" },
    { connectionId: "external" },
    { hasValue: false },
    { missing: true },
    { kind: "login" },
    { keyName: "OTHER" },
  ]) {
    expect(matchesSavedRequest(request, { ...item, ...change })).toBe(false);
  }
  expect(matchesSavedRequest({ ...request, codeDigits: 6 }, item)).toBe(false);
  expect(matchesSavedRequest({ ...request, targetKind: "file" }, item)).toBe(false);
});

test("a saved login must match the requested secure site and any specified username", () => {
  const site = "https://example.test";
  const login = { ...item, keyName: null, website: site, kind: "login", username: "sample" };
  const ask = { ...request, targetKind: "site", site };
  expect(matchesSavedRequest(ask, login)).toBe(true);
  expect(matchesSavedRequest({ ...ask, username: "sample" }, login)).toBe(true);
  expect(matchesSavedRequest({ ...ask, username: "other" }, login)).toBe(false);
  expect(matchesSavedRequest({ ...ask, codeDigits: 6 }, login)).toBe(false);
  expect(matchesSavedRequest(ask, { ...login, website: site + ".invalid" })).toBe(false);
  expect(matchesSavedRequest(ask, { ...login, website: site + ":444" })).toBe(false);
  const insecure = site.replace("https", "http");
  expect(matchesSavedRequest({ ...ask, site: insecure }, { ...login, website: insecure })).toBe(false);
});
