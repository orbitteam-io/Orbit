import { describe, expect, test } from "bun:test";
import { parseColor } from "../src/sky/math";
import {
  HEADER_AREA,
  headerField,
  isDarkSurface,
  PHONE_AREA,
  phoneField,
  STAR_SHARE,
  skyHourOf,
  starAt,
  workspaceInk,
  workspaceTones,
} from "../src/sky/workspace";

describe("which sky a server gets", () => {
  test("Orbit and its subdomains are the Cloud's day", () => {
    for (const host of ["orbitteam.io", "app.orbitteam.io", "ORBITTEAM.IO", "orbitteam.io:443"])
      expect(skyHourOf(host)).toBe("day");
  });
  test("any other host is one's own: dusk", () => {
    for (const host of ["macbook.tail1234.ts.net", "chat.acme.com", "localhost:5173", "notorbitteam.io", ""])
      expect(skyHourOf(host)).toBe("dusk");
  });
});

describe("tones", () => {
  test("from the surface into the hour's light, four in all", () => {
    for (const hour of ["day", "dusk"] as const)
      for (const surface of ["#f6f9fd", "#0d1015"]) {
        const tones = workspaceTones(hour, surface);
        expect(tones).toHaveLength(4);
        expect(tones[0]).toBe(surface);
      }
    expect(workspaceTones("day", "#f6f9fd")).not.toEqual(workspaceTones("dusk", "#f6f9fd"));
  });
  test("a dark surface gets deeper tones and dimmer stars", () => {
    expect(isDarkSurface("#0d1015")).toBe(true);
    expect(isDarkSurface("#f6f9fd")).toBe(false);
    expect(workspaceInk("day", "#f6f9fd").bright).toBe("#ffffff");
    expect(workspaceInk("day", "#0d1015").bright).not.toBe("#ffffff");
    // Over the header's faint field on a light surface: the sky's own deeper tones, thinned toward the surface.
    const surface = parseColor("#f6f9fd");
    const away = (color: string) => parseColor(color).reduce((sum, c, i) => sum + Math.abs(c - (surface[i] ?? 0)), 0);
    const ink = workspaceInk("dusk", "#f6f9fd", true);
    expect(away(ink.bright)).toBeGreaterThan(0);
    expect(away(ink.bright)).toBeLessThan(away(workspaceTones("dusk", "#f6f9fd")[3] ?? ""));
    expect(away(ink.dim)).toBeLessThan(away(ink.bright));
  });
});

describe("fields", () => {
  test("the header's sky: light, from the left, gone before the sidebar's edge and at its foot", () => {
    expect(headerField(0.02, 0.2, 0)).toBeGreaterThan(0.3);
    expect(headerField(0.02, 0.2, 0)).toBeLessThan(0.5);
    expect(headerField(0.2, 0.2, 0)).toBeGreaterThan(headerField(0.5, 0.2, 0));
    for (const t of [0, 3]) expect(headerField(0.85, 0.3, t)).toBeLessThan(0.01);
    expect(headerField(0.1, 1, 0)).toBeLessThan(0.01);
  });
  test("the phone's sky: fullest on top, gone toward the list", () => {
    expect(phoneField(0.5, 0.05, 0)).toBeGreaterThan(0.6);
    expect(phoneField(0.5, 1, 0)).toBeLessThan(0.06);
  });
});

describe("stars", () => {
  const w = 68;
  const h = 26;
  test("nothing over the name nor at the sidebar's edge, at either place", () => {
    for (const hour of ["day", "dusk"] as const)
      for (let t = 0; t < 40; t += 0.5)
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            if (x >= w * HEADER_AREA.x0 && x < w * HEADER_AREA.x1) continue;
            expect(starAt(x, y, w, h, t, HEADER_AREA, hour)).toBe(0);
          }
  });
  test("the Cloud's space holds a few more stars than a server of one's own", () => {
    const count = (hour: "day" | "dusk") => {
      let n = 0;
      for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) if (starAt(x, y, 200, 200, 1, PHONE_AREA, hour)) n++;
      return n;
    };
    expect(STAR_SHARE.day).toBeLessThan(STAR_SHARE.dusk);
    expect(count("day")).toBeGreaterThan(count("dusk"));
  });
  test("on the phone, stars stay above the title (the area's top band)", () => {
    const ph = 50;
    for (const t of [0, 7.3, 120])
      for (let y = 0; y < ph; y++)
        for (let x = 0; x < w; x++)
          if (starAt(x, y, w, ph, t, PHONE_AREA, "day")) expect(y).toBeLessThanOrEqual(ph * PHONE_AREA.y1);
  });
  test("a few stars in the area, none outside it", () => {
    let stars = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const s = starAt(x, y, w, h, 1, HEADER_AREA);
        if (s && (y < h * HEADER_AREA.y0 || y > h * HEADER_AREA.y1)) throw new Error(`star outside at ${x},${y}`);
        if (s) stars++;
      }
    expect(stars).toBeGreaterThan(0);
    expect(stars).toBeLessThan(40);
  });
});
