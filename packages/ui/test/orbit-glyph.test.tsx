import { expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { render } from "@testing-library/react";
import { OrbitGlyph } from "../src";

test("keeps the custom face and adds one decorative activity dot without rings", () => {
  const { container } = render(
    <OrbitGlyph appearance={{ color: "indigo" }}>
      <span className="face" />
    </OrbitGlyph>,
  );
  const glyph = container.querySelector<HTMLElement>(".ac-orbit");
  expect(glyph?.querySelector(".face")).not.toBeNull();
  expect(glyph?.querySelectorAll(".ac-orbit__activity")).toHaveLength(1);
  expect(glyph?.querySelector(".ac-orbit__activity")?.getAttribute("aria-hidden")).toBe("true");
  expect(glyph?.querySelector("svg")).toBeNull();
  expect(glyph?.style.getPropertyValue("--orbit-lh")).not.toBe("");
  expect(glyph?.style.getPropertyValue("--orbit-dh")).not.toBe("");
});
