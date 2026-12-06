import { describe, expect, test } from "bun:test";
import { keyGuide } from "../src/lib/key-guides";

describe("keyGuide", () => {
  test("GitHub's page comes with the name and the scopes filled in", () => {
    const g = keyGuide("github");
    expect(g?.prefilled).toBe(true);
    const url = new URL(g?.url ?? "");
    expect(url.origin + url.pathname).toBe("https://github.com/settings/tokens/new");
    expect(url.searchParams.get("description")).toBe("Orbit");
    expect(url.searchParams.get("scopes")).toBe("repo,read:org,workflow,project");
  });
  test("a GitLab of one's own gets the same page at its address", () => {
    expect(keyGuide("gitlab", "https://git.company.com/")?.url).toBe(
      "https://git.company.com/-/user_settings/personal_access_tokens?name=Orbit&scopes=api,write_repository",
    );
    expect(keyGuide("gitlab", "http://git.company.com")).toBeNull();
    expect(keyGuide("gitlab", "not an address")).toBeNull();
  });
  test("an unknown connector, or another one at a typed address, has no page", () => {
    expect(keyGuide("git")).toBeNull();
    expect(keyGuide(null)).toBeNull();
    expect(keyGuide("github", "https://example.com")).toBeNull();
  });
  test("every page is an https address", () => {
    for (const id of [
      "github",
      "gitlab",
      "bitbucket",
      "sentry",
      "linear",
      "telegram",
      "stripe",
      "supabase",
      "resend",
    ]) {
      expect(keyGuide(id)?.url.startsWith("https://")).toBe(true);
    }
    expect(keyGuide("telegram")?.bot).toBe("BotFather");
  });
});
