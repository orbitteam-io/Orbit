import { useDesktopLatest } from "@cyryx-orbit/client";
import { formatBytes } from "@cyryx-orbit/client/lib/files";
import { downloadHref, isHandheld } from "@cyryx-orbit/client/lib/machines";
import { Button, Icon, Logo } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useBuildName } from "@/components/devices/parts";
import { buildTarget, INSTALL_SYSTEMS, InstallSteps, type InstallSystem } from "@/components/install/guide";
import { LanguageSelect } from "@/components/LanguageSelect";
import { PhoneStoreButtons } from "@/components/PhoneStoreButtons";
import { DownloadSky } from "@/components/Sky";
import { useDesktopHere } from "@/hooks/useDesktopHere";
import { useDocumentTitle } from "@/lib/desktop";

/** Personalize the download without assuming a handheld visitor is on a Mac. */
export function DownloadPage({ initial, initialArm }: { initial?: InstallSystem; initialArm?: boolean }) {
  const { t, i18n } = useTranslation();
  const here = useDesktopHere();
  const buildName = useBuildName();
  const [picked, setPicked] = useState<InstallSystem | undefined>(initial);
  const [armPicked, setArmPicked] = useState<boolean | undefined>(initialArm);
  const hereSystem: InstallSystem = here?.target === "darwin" ? "mac" : (here?.target ?? "mac");
  const system = picked ?? hereSystem;
  const arm = system !== "mac" && (armPicked ?? (system === hereSystem && here?.arch === "aarch64"));
  const target = buildTarget({ system, arm });
  const build = useDesktopLatest(target.target, target.arch);
  const release = build.data ?? null;
  const name = buildName({ target: target.target, arm });
  const [requested, setRequested] = useState<string | null>(null);
  const mobile =
    typeof navigator !== "undefined" &&
    (isHandheld(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/i.test(navigator.userAgent)));
  const sent = Boolean(release && requested === release.url);
  const showDownload = Boolean(here || picked);
  const hero = useRef<HTMLElement>(null);
  useDocumentTitle(t("install.page.docTitle"));
  const origin = typeof window === "undefined" ? "" : window.location.origin;

  return (
    <div className="dlp oq" data-choose={!showDownload || undefined}>
      <DownloadSky clear={() => [hero.current]} />
      <header className="dlp__bar">
        <Link to="/" aria-label={t("legal.home")}>
          <Logo size={24} />
        </Link>
        <span className="dlp__bar-end">
          <LanguageSelect signedIn={false} align="end" />
          <Button asChild size="sm" variant="ghost">
            <Link to="/">{t("install.quick.web")}</Link>
          </Button>
        </span>
      </header>
      <main className="dlp__main">
        <div className="oq-select">
          <span>{t("install.quick.pick")}</span>
          <fieldset
            className="oq-switch"
            data-system={showDownload ? system : undefined}
            aria-label={t("install.page.system")}
          >
            {INSTALL_SYSTEMS.map((s) => (
              <button
                key={s}
                aria-pressed={showDownload && system === s}
                type="button"
                onClick={() => {
                  if (showDownload && system === s) return;
                  setPicked(s);
                  setArmPicked(undefined);
                  setRequested(null);
                }}
              >
                {t(`machines.os.${buildTarget({ system: s, arm: false }).target}`)}
              </button>
            ))}
          </fieldset>
        </div>
        <section className="dlp__hero" ref={hero}>
          <img className="dlp__icon" src="/icon-512.png" alt="" />
          <div
            className="oq-product"
            key={showDownload ? `${system}-${arm}` : "web"}
            aria-live="polite"
            aria-atomic="true"
          >
            <h1>
              {showDownload
                ? t("install.quick.title", { system: t(`machines.os.${target.target}`) })
                : t("install.page.title")}
              <span className="dlp__beta">
                <Icon name="bolt" size={14} />
                {t("install.page.beta")}
              </span>
            </h1>
            <p>
              {showDownload
                ? t(`install.quick.${system}`, { arch: arm ? "ARM64" : "x64" })
                : mobile
                  ? t("install.quick.mobile")
                  : t("install.quick.pick")}
            </p>
          </div>
          {!showDownload && (
            <Button asChild variant="primary" className="oq-go">
              <Link to="/">{t("install.quick.go")}</Link>
            </Button>
          )}
          {showDownload && (
            <div className="dlp__get">
              {release ? (
                <>
                  <Button asChild size="lg" variant="primary">
                    <a
                      href={downloadHref(release.url, origin)}
                      data-requested={sent || undefined}
                      onClick={() => setRequested(release.url)}
                      download
                    >
                      <Icon name="download" />
                      {requested === release.url
                        ? t("install.quick.downloadAgain")
                        : t("devices.downloadFor", { system: name })}
                    </a>
                  </Button>
                  <small>
                    {release.size
                      ? t("install.page.versionSize", {
                          version: release.version,
                          size: formatBytes(i18n.language, release.size),
                        })
                      : t("install.page.version", { version: release.version })}
                  </small>
                </>
              ) : build.isPending ? (
                <Button size="lg" variant="primary" icon="download" loading disabled>
                  {t("devices.downloadFor", { system: name })}
                </Button>
              ) : (
                <div role="status" className="dlp__get-note">
                  {build.isError ? t("install.page.unavailable") : t("install.page.soon", { system: name })}
                  <Button type="button" size="sm" onClick={() => void build.refetch()} loading={build.isFetching}>
                    {t("install.quick.retry")}
                  </Button>
                </div>
              )}
              {system !== "mac" && (
                <button
                  type="button"
                  className="ac-link dlp__arch"
                  onClick={() => {
                    setArmPicked(!arm);
                    setRequested(null);
                  }}
                >
                  {arm ? t("install.page.useX64") : t("install.page.useArm")}
                </button>
              )}
            </div>
          )}
        </section>
        {showDownload && sent && (
          <p role="status" className="oq-note">
            <Icon name="download" size={16} />
            {t("install.quick.sent")}
          </p>
        )}
        {showDownload && release && (
          <section aria-labelledby="dlp-steps">
            <div className="dlp__guide-head">
              <h2 id="dlp-steps">{t("install.quick.guide")}</h2>
            </div>
            <InstallSteps key={`${system}-${arm}`} build={{ system, arm }} release={release} requested={sent} />
          </section>
        )}
        {showDownload && !build.isPending && !release && (
          <div className="oq-note">
            <span>{t("install.quick.needed")}</span>
            <Link className="ac-link" to="/">
              {t("install.quick.web")}
            </Link>
          </div>
        )}
        <section className="dlp__why dlp__phone" aria-labelledby="dlp-phone">
          <Icon name="phone" size={20} />
          <div>
            <h2 id="dlp-phone">{t("appsDownload.phone")}</h2>
            <p>{t("appsDownload.phoneText")}</p>
            <div className="dlp__stores">
              <PhoneStoreButtons />
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
