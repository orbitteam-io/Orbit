import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = (path: string) => readFileSync(join(import.meta.dir, "..", "src", path), "utf8");

test("the Orbi finish is kept per person and applied again when the session changes", () => {
  const preference = source("lib/orbi-style.ts");
  expect(preference).toMatch(/STORED\.orbiStyle.*userId/);
  expect(preference).toContain("userId ? orbiStyleOf(readValueSync(orbiStyleName(userId))) : DEFAULT_ORBI_STYLE");
  expect(preference).toContain("if (!userId) return;");
  expect(preference).toContain("writeValueSync(orbiStyleName(userId), next);");
  expect(preference).toContain("setOrbiStyle(next);");

  const session = source("providers/session.tsx");
  expect(session).toContain("applyOrbiStylePreference(userId);");
});

test("account settings show both localized choices with a visual preview", () => {
  const account = source("features/me/AccountPage.tsx");
  expect(account).toContain('t("orbiStyle.title")');
  expect(account).toContain('t("orbiStyle.help")');
  expect(account).toContain('require("../../../assets/orbis/nova-s.webp")');
  expect(account).toContain('require("../../../assets/orbis/dots/nova-s.webp")');
  expect(account).toContain('onPress={() => orbi.setStyle("space")}');
  expect(account).toContain('onPress={() => orbi.setStyle("dots")}');
});
