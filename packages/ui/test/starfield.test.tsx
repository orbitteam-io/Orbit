import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "../testing/dom";

setupDom();

import { cleanup, render } from "@testing-library/react";
import { PlanetOrbit, Starfield, starsOf } from "../src";

afterEach(cleanup);

describe("Starfield", () => {
  test("the same seed draws the same sky, inside the field", () => {
    const a = starsOf(40, 5);
    expect(a).toEqual(starsOf(40, 5));
    expect(a).not.toEqual(starsOf(40, 6));
    for (const s of a) {
      expect(s.x).toBeGreaterThanOrEqual(0);
      expect(s.x).toBeLessThanOrEqual(1000);
      expect(s.y).toBeLessThanOrEqual(600);
      expect(s.o).toBeLessThanOrEqual(1);
    }
    expect(a.some((s) => s.twinkle > 0)).toBe(true);
  });

  test("decorative: stars, an orbit with its satellite each, and meteors when asked", () => {
    const { container } = render(<Starfield stars={12} orbits={[200, 320]} />);
    const svg = container.querySelector("svg.ac-stars");
    expect(svg?.getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll(".ac-stars__star")).toHaveLength(12);
    expect(container.querySelectorAll(".ac-stars__orbit")).toHaveLength(2);
    expect(container.querySelectorAll(".ac-stars__moon")).toHaveLength(2);
    expect(container.querySelectorAll(".ac-stars__meteor").length).toBeGreaterThan(0);
    cleanup();
    const still = render(<Starfield stars={3} meteors={false} />);
    expect(still.container.querySelector(".ac-stars__meteor")).toBeNull();
  });

  test("a planet's satellite passes behind it and in front of it", () => {
    const { container } = render(<PlanetOrbit color="#7b6cff" />);
    expect(container.querySelectorAll(".ac-planet-orbit__moon")).toHaveLength(2);
    expect(container.querySelector("clipPath")).not.toBeNull();
    expect((container.querySelector("svg") as SVGElement).style.getPropertyValue("--planet")).toBe("#7b6cff");
  });
});
