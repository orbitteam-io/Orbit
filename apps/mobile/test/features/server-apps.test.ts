import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (f: string) => readFileSync(join(import.meta.dir, "../../src", f), "utf8");

describe("the server's own apps on the phone (ADR 0271)", () => {
  const group = src("features/connectors/ServerApps.tsx");

  test("the team's connectors show the group, Personal never", () => {
    expect(src("features/connectors/ConnectorsScreen.tsx")).toContain("{personal ? null : <ServerAppsGroup");
  });

  test("the guide is the web's: the vendor's page, the callback, the vendor's own field names", () => {
    expect(group).toContain("guide.url({ publicUrl: publicUrlOf(redirectUri), redirectUri })");
    expect(group).toContain("copyText(serverAppAddress(guide, redirectUri))");
    expect(group).toContain('input("clientId", guide.idLabel, Boolean(guide.keyed))');
    expect(group).toMatch(/input\(\s+"clientSecret",[\s\S]*?guide\.secretLabel,\s+true,\s+\)/);
    expect(group).toContain("serverAppReady(guide, draft)");
  });

  test("an app from the environment is read-only, and turning one off asks first", () => {
    expect(group).toContain('onPress={row.source === "env" ? undefined');
    expect(group).toMatch(/confirmAction\(\{\s+title: t\("settings\.serverApps\.remove\.title"/);
  });
});
