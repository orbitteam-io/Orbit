import type { DesktopRelease } from "@cyryx-orbit/client";
import { Button, Icon, Logo } from "@cyryx-orbit/ui";
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { type DesktopDownload, DownloadButtons, useBuildName, useDesktopDownloads } from "@/components/devices/parts";
import { CommandBlock } from "@/components/machine-bits";
import { SCENE_H, SCENE_W, Scene, type SceneId } from "./scenes";
import { INSTALL_SYSTEMS, type InstallSystem, systemOfParam } from "./systems";
import "./install.css";

// The public guide and the pairing dialog share one route per platform.
/** The systems as the `/download` page's address names them (`?system=`): `./systems`. */
export { INSTALL_SYSTEMS, type InstallSystem, systemOfParam };

/** A system and, on Windows and Linux, whether its ARM64 build (a Mac has one build for both chips). */
export interface InstallBuild {
  system: InstallSystem;
  arm: boolean;
}

/** A build as `/api/desktop/latest` asks for it. */
export function buildTarget({ system, arm }: InstallBuild) {
  if (system === "mac") return { target: "darwin", arch: "aarch64" } as const;
  return { target: system, arch: arm ? "aarch64" : "x86_64" } as const;
}

/** The file a release's link downloads (`orbit_<v>_arm64-setup.exe`…), or the name a build's file would have. */
export function fileOf({ system, arm }: InstallBuild, release: DesktopRelease | null): string {
  const named = release?.url.split("?")[0]?.split("/").pop();
  if (named) return decodeURIComponent(named);
  const v = release?.version ?? "<version>";
  if (system === "windows") return `orbit_${v}_${arm ? "arm64" : "x64"}-setup.exe`;
  if (system === "linux") return `orbit_${v}_${arm ? "arm64" : "amd64"}.deb`;
  return `orbit_${v}_universal.dmg`;
}

/** What makes a downloaded AppImage run: it comes without the right to, and has no installer. */
export function appImageCommand(url: string): string {
  const file = decodeURIComponent(url.split("?")[0]?.split("/").pop() ?? "");
  return `chmod +x ./${file} && ./${file}`;
}

interface Step {
  scene: SceneId;
  /** The step in one line (under the frames). */
  text: string;
  /** The step in full (the page); `text` when absent. */
  long?: string;
  sub?: string;
  /** `sub` for the frames, where there's room for less. */
  short?: string;
  cmd?: string;
}

function useLinuxSteps(file: string): { why: "install.linux.why"; steps: Step[] } {
  const { t } = useTranslation();
  return {
    why: "install.linux.why",
    steps: [
      {
        scene: "linuxApt",
        text: t("install.linux.apt"),
        long: t("install.linux.aptLong"),
        cmd: `sudo apt install ./${file}`,
      },
      { scene: "linuxOpen", text: t("install.linux.open") },
    ],
  };
}

/**
 * A scene scaled into its box. `zoom` > 1 looks closer, centred on the thing to click (measured from the drawing, so
 * a longer translation still lands on it); 1 shows the whole desktop.
 */
function FitScene({ id, version, file, zoom = 1 }: { id: SceneId; version: string; file: string; zoom?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const shot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const b = box.current;
    const s = shot.current;
    if (!b || !s) return;
    const place = () => {
      const w = b.clientWidth;
      const h = b.clientHeight;
      if (!w || !h) return;
      const k = Math.max(w / SCENE_W, h / SCENE_H) * zoom;
      let fx = SCENE_W / 2;
      let fy = SCENE_H / 2;
      const hit = zoom > 1 ? s.querySelector(".isc-hl") : null;
      if (hit) {
        s.style.transform = "none";
        const r = s.getBoundingClientRect();
        const a = r.width / SCENE_W || 1; // an ancestor's own scale (a dialog opening)
        const c = hit.getBoundingClientRect();
        fx = (c.left + c.width / 2 - r.left) / a;
        fy = (c.top + c.height / 2 - r.top) / a;
      }
      const tx = Math.min(0, Math.max(w - SCENE_W * k, w / 2 - fx * k));
      const ty = Math.min(0, Math.max(h - SCENE_H * k, h / 2 - fy * k));
      s.style.transform = `translate(${tx}px, ${ty}px) scale(${k})`;
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(b);
    void document.fonts?.ready.then(place);
    return () => ro.disconnect();
  }, [zoom]);
  return (
    <div ref={box} className="isc-box" aria-hidden="true">
      <div ref={shot} className="isc-fit">
        <Scene id={id} version={version} file={file} />
      </div>
    </div>
  );
}

/** How close each frame looks at its drawing. */
const ZOOM: Record<SceneId, number> = {
  macDrag: 1,
  macBlocked: 1.25,
  macSettings: 1.3,
  macConfirm: 1.05,
  winKeep: 1.2,
  winMore: 1.1,
  winRun: 1.1,
  linuxApt: 1.05,
  linuxOpen: 1.1,
};

/** Keep the full sequence visible while someone leaves the browser to install the app. */
function QuickGuide({
  build,
  release,
  pair = false,
  compact = false,
  requested = false,
}: {
  build: InstallBuild;
  release: DesktopRelease | null;
  pair?: boolean;
  compact?: boolean;
  requested?: boolean;
}) {
  const { t } = useTranslation();
  const mac = build.system === "mac";
  const linux = build.system === "linux";
  const file = release ? fileOf(build, release) : null;
  const rows = [
    [
      t("install.quick.from"),
      file ?? t(linux ? "install.quick.fileLinux" : mac ? "install.quick.fm" : "install.quick.fc"),
    ],
    linux
      ? [t("install.quick.linuxOpen"), t("install.quick.linuxHint")]
      : [t(mac ? "install.mac.drag" : "install.quick.pc"), t(mac ? "install.mac.dragHint" : "install.quick.pcHint")],
    [
      t(pair ? "install.quick.pair" : "install.quick.signIn"),
      t(pair ? "install.quick.pairHint" : "install.quick.signInHint"),
    ],
  ];
  // A preview, never an estimate of installation progress. The first download draws attention to the file.
  const [preview, setPreview] = useState<{ index: number; requested: boolean; play: number }>();
  const active = preview?.requested === requested ? preview.index : requested ? 0 : 1;
  const figure = useRef<HTMLDivElement>(null);
  function showPreview(index: number, trigger: HTMLButtonElement) {
    // Replay the illustration on request, without remounting the focused control.
    setPreview((previous) => ({ index, requested, play: (previous?.play ?? 0) + 1 }));
    const box = figure.current;
    if (!box) return;
    // Reveal a stacked preview only when the selected instruction can stay visible.
    const rect = box.getBoundingClientRect();
    const button = trigger.getBoundingClientRect();
    if (
      rect.top >= button.bottom &&
      rect.bottom > window.innerHeight &&
      rect.bottom - button.top < window.innerHeight - 12
    ) {
      box.scrollIntoView?.({
        block: "nearest",
        behavior: window.matchMedia?.("(prefers-reduced-motion: no-preference)").matches ? "smooth" : "instant",
      });
    }
  }
  return (
    <div className="oq-guide" data-compact={compact || undefined}>
      <div className="oq-track">
        <ol>
          {rows.map(([label, info], i) => {
            const content = (
              <>
                <span className="oq-index" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="oq-instruction">
                  <strong>{label}</strong>
                  <span>{info}</span>
                </span>
              </>
            );
            return (
              <li key={label}>
                {compact ? (
                  content
                ) : (
                  <button
                    type="button"
                    className="oq-preview"
                    aria-pressed={active === i}
                    onClick={(event) => showPreview(i, event.currentTarget)}
                  >
                    {content}
                    <Icon name="chevronRight" size={16} />
                  </button>
                )}
              </li>
            );
          })}
        </ol>
        {!compact && (
          <div ref={figure} className="oq-figure" aria-hidden="true">
            <div key={`${active}-${preview?.play ?? 0}`} className="oq-frame">
              {active === 2 ? (
                <div className="oq-arrive">
                  <div className="oq-orbit">
                    <i />
                  </div>
                  <AgentAvatar
                    className="oq-kepler"
                    name=""
                    appearance={{ navigator: true }}
                    size="xl"
                    framed={false}
                    state="idle"
                  />
                  <Logo size={26} mono />
                </div>
              ) : active === 1 && (mac || linux) ? (
                <FitScene id={mac ? "macDrag" : "linuxOpen"} version={release?.version ?? ""} file={file ?? ""} />
              ) : (
                <div className="oq-win" data-open={active === 1 || undefined}>
                  <div className="oq-file">
                    <img alt="" src="/icon-512.png" />
                    <span>
                      Orbit<small>{file ?? rows[0]?.[1]}</small>
                    </span>
                    <Icon name={active === 1 ? "chevronRight" : "download"} size={20} />
                  </div>
                  {active === 1 && (
                    <svg
                      aria-hidden="true"
                      className="oq-pointer"
                      viewBox="0 0 24 28"
                      fill="#101932"
                      stroke="white"
                      strokeWidth="1.7"
                      strokeLinejoin="round"
                    >
                      <path d="M2 2 21 15 12 16 7 25Z" />
                    </svg>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
      {!linux && (
        <details className="oq-block">
          <summary>
            <span className="ac-iconline">
              <Icon name="shield" size={16} />
              {t("install.quick.blocked")}
            </span>
            <Icon name="chevronDown" size={14} />
          </summary>
          <p>{t("install.quick.blockedHint")}</p>
          <a
            className="ac-link"
            target="_blank"
            rel="noopener noreferrer"
            href={
              mac
                ? "https://support.apple.com/en-us/102445"
                : "https://support.microsoft.com/windows/virus-and-threat-protection-in-the-windows-security-app-1362f4cd-d71a-b52a-0b66-c2820032b65e"
            }
          >
            {t("install.quick.learn", { vendor: mac ? "Apple" : "Microsoft" })}
          </a>
        </details>
      )}
    </div>
  );
}

export function InstallFrames({
  build,
  release,
  pair = false,
}: {
  build: InstallBuild;
  release: DesktopRelease;
  pair?: boolean;
}) {
  return build.system === "linux" ? (
    <LinuxCompact build={build} release={release} pair={pair} />
  ) : (
    <QuickGuide build={build} release={release} compact pair={pair} />
  );
}
function LinuxCompact({ build, release, pair }: { build: InstallBuild; release: DesktopRelease; pair: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      <QuickGuide build={build} release={release} compact pair={pair} />
      <details className="oq-block">
        <summary>
          {t("install.quick.linuxAlt")}
          <Icon name="chevronDown" size={14} />
        </summary>
        <LinuxFrames build={build} release={release} />
      </details>
    </>
  );
}
function LinuxFrames({ build, release }: { build: InstallBuild; release: DesktopRelease }) {
  const { t } = useTranslation();
  const buildName = useBuildName();
  const { system, arm } = build;
  const file = fileOf(build, release);
  const { why, steps } = useLinuxSteps(file);
  const [at, setAt] = useState(0);
  const go = (i: number) => setAt((i + steps.length) % steps.length);
  const step = steps[at] ?? steps[0];
  if (!step) return null;
  const name = buildName({ target: buildTarget(build).target, arm: arm && system !== "mac" });
  return (
    <section className="ifr" aria-label={t("install.frames", { system: name })}>
      <p className="ifr__lead ac-iconline">
        <Icon name="info" size={16} />
        <span>
          <Trans i18nKey={why} components={{ b: <strong /> }} />
        </span>
      </p>
      <div className="ifr__pic">
        {steps.map((s, i) => (
          <div key={s.scene} className="ifr__frame" data-on={i === at || undefined}>
            <FitScene id={s.scene} version={release.version} file={file} zoom={ZOOM[s.scene]} />
          </div>
        ))}
      </div>
      <div className="ifr__bars" style={{ "--n": steps.length } as CSSProperties}>
        {steps.map((s, i) => (
          <button
            key={s.scene}
            type="button"
            className="ifr__bar"
            aria-label={t("install.step", { n: i + 1 })}
            aria-current={i === at ? "step" : undefined}
            data-done={i < at || undefined}
            data-on={i === at || undefined}
            onClick={() => go(i)}
          >
            {/* A new key restarts the fill when the same step is shown again. */}
            <i key={i === at ? `on-${at}` : "off"} onAnimationEnd={() => go(at + 1)} />
          </button>
        ))}
      </div>
      <div className="ifr__cap" aria-live="polite">
        <span className="ifr__n">{at + 1}</span>
        <span className="ifr__text">
          {step.text}
          {(step.short ?? step.sub) && <small>{step.short ?? step.sub}</small>}
        </span>
        <span className="ifr__nav">
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="chevronLeft"
            aria-label={t("install.previous")}
            onClick={() => go(at - 1)}
          />
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="chevronRight"
            aria-label={t("install.next")}
            onClick={() => go(at + 1)}
          />
        </span>
      </div>
      <a
        className="ifr__more ac-link"
        href={`/download?system=${system}${arm && system !== "mac" ? "&arch=arm64" : ""}`}
        target="_blank"
        rel="noreferrer"
      >
        {t("install.fullGuide")} <Icon inline name="arrowRight" size={14} />
      </a>
    </section>
  );
}

/**
 * "Download for …" and, under it, the frames of the build picked (this computer's, or the one chosen in Other
 * systems). Nothing under it while that build has no release.
 */
export function DownloadWithGuide({
  primary = false,
  pair = false,
  onLine,
}: {
  primary?: boolean;
  pair?: boolean;
  onLine?: (shell: "unix" | "windows") => void;
}) {
  const { latest, mine } = useDesktopDownloads();
  const [picked, setPicked] = useState<DesktopDownload | null>(null);
  const build = picked ?? mine ?? null;
  const release = build ? latest[build.id].data : null;
  return (
    <>
      <span className="dv-step__acts">
        <DownloadButtons primary={primary} onLine={onLine} onPick={setPicked} />
      </span>
      {build && release && (
        <InstallFrames
          pair={pair && build.id === mine?.id}
          key={build.id}
          build={{ system: build.platform, arm: build.arm }}
          release={release}
        />
      )}
    </>
  );
}

/** Every step of a system with its drawing, in a numbered line (the `/download` page). */
export function InstallSteps({
  build,
  release,
  requested = false,
}: {
  build: InstallBuild;
  release: DesktopRelease | null;
  requested?: boolean;
}) {
  const { t } = useTranslation();
  const { system } = build;
  const version = release?.version ?? "";
  const file = fileOf(build, release);
  const { steps } = useLinuxSteps(file);
  if (system !== "linux") return <QuickGuide build={build} release={release} requested={requested} />;
  return (
    <>
      <QuickGuide build={build} release={release} requested={requested} />
      <details className="oq-block">
        <summary>
          <span className="ac-iconline">
            <Icon name="computer" size={16} />
            {t("install.quick.linuxDeb")}
          </span>
          <Icon name="chevronDown" size={14} />
        </summary>
        <ol className="ist">
          {steps.map((s, i) => (
            <li key={s.scene} className="ist__step">
              <div className="ist__text">
                <span className="ist__n">{i + 1}</span>
                <div>
                  <p className="ist__line">{s.long ?? s.text}</p>
                  {s.sub && <p className="ist__sub">{s.sub}</p>}
                  {s.cmd && <CommandBlock command={s.cmd} copied={t("install.copied")} />}
                </div>
              </div>
              <div className="ist__shot">
                <FitScene id={s.scene} version={version} file={file} />
              </div>
            </li>
          ))}
        </ol>
      </details>
      {/* A distribution that takes no deb (Arch, Fedora…): the same release's AppImage, when it has one. */}
      {system === "linux" && release?.appImage && (
        <div className="ist__stuck ac-iconline">
          <Icon name="question" />
          <div>
            <p className="ist__line">{t("install.linux.otherTitle")}</p>
            <p className="ist__sub">{t("install.linux.otherText")}</p>
            <Button asChild size="sm">
              <a href={release.appImage.url} download>
                <Icon name="download" />
                {t("install.linux.appImage")}
              </a>
            </Button>
            <details className="oq-block">
              <summary>
                {t("codeSessions.panel.terminal")}
                <Icon name="chevronDown" size={14} />
              </summary>
              <CommandBlock command={appImageCommand(release.appImage.url)} copied={t("install.copied")} />
            </details>
          </div>
        </div>
      )}
    </>
  );
}
