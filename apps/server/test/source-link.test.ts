import { describe, expect, test } from "bun:test";
import { sourceOf } from "../src/version";

const repo = "https://github.com/CyryxLabs/Orbit";
const sha = "4f1c2a9e8b7d6c5b4a39281706f5e4d3c2b1a098";

describe("sourceOf: where the About screen's Source code opens (AGPL-3.0 section 13, ADR 0312)", () => {
  test("without a revision, SOURCE_URL itself", () => {
    expect(sourceOf({ SOURCE_URL: repo, SOURCE_REVISION: undefined })).toBe(repo);
  });

  test("with one, the commit the server was built from on hosts that open /tree/<commit>", () => {
    expect(sourceOf({ SOURCE_URL: repo, SOURCE_REVISION: sha })).toBe(`${repo}/tree/${sha}`);
    expect(sourceOf({ SOURCE_URL: `${repo}/`, SOURCE_REVISION: sha })).toBe(`${repo}/tree/${sha}`);
    expect(sourceOf({ SOURCE_URL: `${repo}.git`, SOURCE_REVISION: sha })).toBe(`${repo}/tree/${sha}`);
    expect(sourceOf({ SOURCE_URL: "https://gitlab.com/group/sub/fork", SOURCE_REVISION: "4f1c2a9" })).toBe(
      "https://gitlab.com/group/sub/fork/tree/4f1c2a9",
    );
    expect(sourceOf({ SOURCE_URL: "https://codeberg.org/me/orbit", SOURCE_REVISION: sha })).toBe(
      `https://codeberg.org/me/orbit/tree/${sha}`,
    );
  });

  test("any other address stays as it is: an archive, another host, or no repository in it", () => {
    for (const url of [
      "https://example.com/orbit-source.tar.gz",
      "https://github.com/CyryxLabs",
      "https://github.com/CyryxLabs/Orbit?tab=readme",
      "https://git.example.com/me/orbit",
    ]) {
      expect(sourceOf({ SOURCE_URL: url, SOURCE_REVISION: sha })).toBe(url);
    }
  });
});
