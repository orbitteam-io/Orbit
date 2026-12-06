import { describe, expect, test } from "bun:test";
import { publicUrlOf, SERVER_APP_GUIDES, serverAppReady } from "../src/lib/server-apps";

const AT = {
  publicUrl: "https://orbit.example.com",
  redirectUri: "https://orbit.example.com/api/app/connectors/oauth/callback",
};

describe("server app guides", () => {
  test("every service the server takes an app for has a page on https", () => {
    for (const id of ["x", "tiktok", "threads", "meta-ads", "github", "gitlab", "bitbucket", "linear", "sentry"]) {
      expect(SERVER_APP_GUIDES[id]?.url(AT).startsWith("https://")).toBe(true);
    }
  });
  test("GitHub's form opens with the name, the site and the callback filled in", () => {
    const url = new URL(SERVER_APP_GUIDES.github?.url(AT) ?? "");
    expect(url.origin + url.pathname).toBe("https://github.com/settings/applications/new");
    expect(url.searchParams.get("oauth_application[name]")).toBe("Orbit");
    expect(url.searchParams.get("oauth_application[url]")).toBe(AT.publicUrl);
    expect(url.searchParams.get("oauth_application[callback_url]")).toBe(AT.redirectUri);
  });
  test("the server's address comes from the redirect URI", () => {
    expect(publicUrlOf(AT.redirectUri)).toBe(AT.publicUrl);
    expect(publicUrlOf("not an address")).toBe("not an address");
  });
  test("save waits for both values, and Meta Ads for its configuration too", () => {
    const x = SERVER_APP_GUIDES.x;
    const meta = SERVER_APP_GUIDES["meta-ads"];
    if (!x || !meta) throw new Error("missing guide");
    expect(serverAppReady(x, { clientId: "a", clientSecret: " ", configId: "" })).toBe(false);
    expect(serverAppReady(x, { clientId: "a", clientSecret: "b", configId: "" })).toBe(true);
    expect(serverAppReady(meta, { clientId: "a", clientSecret: "b", configId: "" })).toBe(false);
    expect(serverAppReady(meta, { clientId: "a", clientSecret: "b", configId: "c" })).toBe(true);
  });
});
