import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@cyryx-orbit/ui/testing/dom";

setupDom();

import type { DesktopRelease } from "@cyryx-orbit/client";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { appImageCommand, InstallSteps } from "@/components/install/guide";
import { createI18n } from "@/i18n";

afterEach(() => cleanup());

const DEB = "https://app.example.com/api/desktop/download/0.7.1/orbit_0.7.1_amd64.deb";
const APP_IMAGE = "https://app.example.com/api/desktop/download/0.7.1/orbit_0.7.1_amd64.AppImage";
const release = (over: Partial<DesktopRelease> = {}): DesktopRelease => ({
  version: "0.7.1",
  url: DEB,
  sha256: "a".repeat(64),
  publishedAt: "2026-11-11T12:00:00Z",
  ...over,
});

const steps = (system: "linux" | "mac" | "windows", r: DesktopRelease) =>
  render(
    <I18nextProvider i18n={createI18n("en")}>
      <InstallSteps build={{ system, arm: false }} release={r} />
    </I18nextProvider>,
  ).container;

describe("the download page on Linux: the AppImage for a distribution that takes no deb", () => {
  test("under the deb's steps: who it is for, its download and the line that runs it", () => {
    const el = steps("linux", release({ appImage: { url: APP_IMAGE, sha256: "b".repeat(64) } }));
    const block = el.querySelector(".ist__stuck");
    expect(block?.querySelector(".ist__line")?.textContent).toBe(
      "On Arch, Fedora or another system that doesn't take a .deb?",
    );
    const link = block?.querySelector("a");
    expect(link?.textContent).toBe("Download the AppImage");
    expect(link?.getAttribute("href")).toBe(APP_IMAGE);
    expect(block?.textContent).toContain("chmod +x ./orbit_0.7.1_amd64.AppImage && ./orbit_0.7.1_amd64.AppImage");
    // The deb's own steps stay as they were.
    expect(el.textContent).toContain("sudo apt install ./orbit_0.7.1_amd64.deb");
  });

  test("a release without an AppImage, and a Mac, show none", () => {
    expect(steps("linux", release()).querySelector(".ist__stuck")).toBeNull();
    const mac = steps("mac", release({ appImage: { url: APP_IMAGE, sha256: "b".repeat(64) } }));
    expect(mac.textContent).not.toContain("AppImage");
  });

  test("the line names the file the link downloads", () => {
    expect(appImageCommand(`${APP_IMAGE}?x=1`)).toBe(
      "chmod +x ./orbit_0.7.1_amd64.AppImage && ./orbit_0.7.1_amd64.AppImage",
    );
  });
});

describe("guided first install", () => {
  for (const [platform, file, action] of [
    ["mac", "Orbit_universal.dmg", "Drag Orbit to Applications"],
    ["windows", "Orbit_x64-setup.exe", "Finish installing"],
  ] as const) {
    test(`${platform} has one stable checklist with a safe fallback`, () => {
      const el = steps(platform, release({ url: `/builds/${file}?signature=private` }));
      expect(el.querySelectorAll(".oq-track li")).toHaveLength(3);
      expect(el.textContent).toContain(file);
      expect(el.textContent).toContain(action);
      expect(el.textContent).not.toContain("signature=private");
      expect(el.textContent).not.toContain("xattr");
      expect(el.textContent).not.toContain("Run anyway");
      expect(el.querySelector("details")?.open).toBe(false);
      expect(el.querySelector("details a")?.getAttribute("href")).toMatch(
        /^https:\/\/support\.(apple|microsoft)\.com\//,
      );
    });
  }
});

describe("manual previews never claim to know installation progress", () => {
  for (const system of ["mac", "windows", "linux"] as const) {
    test(`${system}: choose any step without navigating or hiding the instructions`, () => {
      const el = steps(system, release());
      const options = Array.from(el.querySelectorAll<HTMLButtonElement>(".oq-preview"));
      const selected = () => options.map((button) => button.getAttribute("aria-pressed"));
      expect(options).toHaveLength(3);
      expect(selected()).toEqual(["false", "true", "false"]);
      const scene = el.querySelector(".oq-frame");
      fireEvent.click(options[1] as HTMLButtonElement);
      expect(el.querySelector(".oq-frame")).not.toBe(scene);
      expect(el.querySelector(".oq-preview[aria-pressed=true]")).toBe(options[1] ?? null);
      fireEvent.click(options[2] as HTMLButtonElement);
      expect(selected()).toEqual(["false", "false", "true"]);
      expect(el.querySelector(".oq-arrive .oq-kepler canvas")).toBeTruthy();
      expect(el.querySelector(".oq-arrive img")).toBeNull();
      fireEvent.click(options[0] as HTMLButtonElement);
      expect(selected()).toEqual(["true", "false", "false"]);
      expect(el.querySelector(".oq-file")?.textContent).toContain("orbit_0.7.1_amd64.deb");
      expect(el.querySelectorAll(".oq-instruction")).toHaveLength(3);
    });
  }
  test("the first download request leads to the file, and later rerenders respect manual navigation", () => {
    const i18n = createI18n("en");
    const view = (requested: boolean) => (
      <I18nextProvider i18n={i18n}>
        <InstallSteps
          build={{ system: "windows", arm: false }}
          release={release({ url: "/builds/orbit-setup.exe" })}
          requested={requested}
        />
      </I18nextProvider>
    );
    const { container, rerender } = render(view(false));
    const pressed = () => container.querySelector(".oq-preview[aria-pressed=true]");
    const last = container.querySelectorAll(".oq-preview").item(2);
    fireEvent.click(last);
    rerender(view(true));
    expect(pressed()?.textContent).toContain("orbit-setup.exe");
    fireEvent.click(last);
    rerender(view(true));
    expect(pressed()).toBe(last);
  });
});
