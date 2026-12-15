import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "../../..");
const html = readFileSync(join(import.meta.dir, "../index.html"), "utf8");
const generator = readFileSync(join(root, "packages/ui/scripts/app-icons.mjs"), "utf8");

const pngSize = (path: string) => {
  const bytes = readFileSync(path);
  expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
};

const jpegSize = (bytes: Buffer) => {
  for (let at = 2; at + 9 < bytes.length; ) {
    if (bytes[at] !== 0xff) throw new Error("invalid JPEG marker");
    const marker = bytes[at + 1] as number;
    if (marker >= 0xc0 && marker <= 0xc3) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
    at += 2 + bytes.readUInt16BE(at + 2);
  }
  throw new Error("JPEG has no size marker");
};

describe("Orbit's launch identity across app surfaces", () => {
  test("the browser mark is generated from the approved vector source with a cache version", () => {
    const source = readFileSync(join(root, "packages/ui/scripts/app-icons/orbit-brand.svg"), "utf8");
    expect(readFileSync(join(import.meta.dir, "../public/favicon.svg"), "utf8")).toBe(source);
    expect(source).toContain('fill="#111933"');
    expect(source).toContain('fill="#FF594C"');
    expect(html).toContain('href="/favicon.ico?v=fusion-03"');
    expect(html).toContain('href="/apple-touch-icon.png?v=fusion-03"');
  });

  test("link previews use the launch card and describe what is visibly on it", () => {
    const card = readFileSync(join(import.meta.dir, "../public/og-fusion.jpg"));
    expect([...card.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
    expect(jpegSize(card)).toEqual([1200, 630]);
    expect(html).toContain('content="https://app.orbitteam.io/og-fusion.jpg?v=fusion-03"');
    expect(html).toContain('content="One message. An AI team at work."');
    expect(html).toContain('name="twitter:image:alt"');
    expect(html).toContain("animated Orbi crew");
  });

  test("the shared generator owns the default web, phone and extension assets", () => {
    expect(generator).toContain('readFileSync(join(ROOT, "packages/ui/scripts/app-icons/orbit-brand.png"))');
    expect(generator).toContain('write("apps/mobile/assets/images/logo-mark.png"');
    expect(generator).toContain('write("apps/web/public/logo-mark.png"');
    expect(generator).toContain('write("apps/extension/public/icons/mark.png"');
    expect(generator).toContain("apps/extension/public/icons/");
    expect(pngSize(join(root, "apps/mobile/assets/app-icons/night/ios.png"))).toEqual([1024, 1024]);
    expect(pngSize(join(root, "apps/mobile/assets/images/logo-mark.png"))).toEqual([480, 480]);
    expect(pngSize(join(root, "apps/web/public/logo-mark.png"))).toEqual([512, 512]);
    expect(pngSize(join(root, "apps/extension/public/icons/mark.png"))).toEqual([96, 96]);
    for (const size of [16, 32, 48, 128])
      expect(pngSize(join(root, `apps/extension/public/icons/${size}.png`))).toEqual([size, size]);
  });

  test("desktop changes only the shipped icon while leaving optional scenes selectable", () => {
    const desktop = readFileSync(join(root, "apps/desktop/scripts/icons.ts"), "utf8");
    expect(desktop).toContain("const shipped = id === APP_ICON_IDS[0]");
    expect(desktop).toContain("shipped ? resize(brand, 1024) : render(1024, macLayers(scene.light()))");
    expect(desktop).toContain("for (const id of APP_ICON_IDS)");
  });
});
