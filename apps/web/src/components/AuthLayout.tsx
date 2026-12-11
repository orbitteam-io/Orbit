import { type HostLook, useAuthConfig } from "@cyryx-orbit/client";
import { DOCS_SITE } from "@cyryx-orbit/i18n/docs";
import { Logo } from "@cyryx-orbit/ui";
import { hasLightInk } from "@cyryx-orbit/ui/org-logo";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { LaunchStage } from "@/components/launch/LaunchStage";
import { useWorkspaceAccent } from "@/lib/theme";
import { LanguageSelect } from "./LanguageSelect";
import "./auth.css";

/**
 * Sign in, sign up and new password on the launch stage (ADR 0280 addendum of 2026-12-08): the logo and the language
 * on top (signed out: the next sign-in sends it), the product's line over the horizon and one calm question at a time
 * in a glass column under it. `languages={false}` for a signed-in screen in that
 * look, already in the person's language.
 */
export function AuthShell({ children, languages = true }: { children: ReactNode; languages?: boolean }) {
  // A registered host (ADR 0194): its look in place of the product's, here only.
  const host = useAuthConfig().data?.host ?? null;
  return (
    <AuthFrame host={host} languages={languages}>
      {children}
    </AuthFrame>
  );
}

/** `AuthShell`'s look for a known `host` (null: the product's own), asking the server nothing. */
export function AuthFrame({
  host = null,
  languages = true,
  children,
}: {
  host?: HostLook | null;
  languages?: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <LaunchStage
      className={host ? "auth auth--host" : "auth"}
      top={
        <>
          {/* The product's own mark crowns its line over the horizon instead (below); a host's stays here. */}
          {host ? (
            <span className="auth__logo">
              <HostLockup host={host} />
            </span>
          ) : (
            <span />
          )}
          {languages && (
            <span className="auth__lang">
              <LanguageSelect signedIn={false} align="end" />
            </span>
          )}
        </>
      }
    >
      {/* Signed out only: a `languages={false}` screen shows inside a workspace, whose shell paints its own accent. */}
      {host && languages && <HostAccent accent={host.accent} />}
      <main className="auth__col">
        {!host && (
          <div className="auth__hero">
            <Logo size={44} className="auth__crown" />
            <b>{t("auth.sky.title")}</b>
            <span>{t("auth.sky.text")}</span>
          </div>
        )}
        <div className="auth__glass ls-glass">{children}</div>
        {host?.poweredBy && (
          <p className="auth__powered">
            <a className="ac-link" href={DOCS_SITE}>
              {t("auth.poweredBy")}
            </a>
          </p>
        )}
      </main>
    </LaunchStage>
  );
}

/** A registered host's accent on the document while a page before sign-in shows (`useWorkspaceAccent`). */
function HostAccent({ accent }: { accent: string | null }) {
  useWorkspaceAccent(accent);
  return null;
}

/** A registered host's logo, or its name alone in the heading face when it has none. */
function HostLockup({ host }: { host: HostLook }) {
  return host.logoUrl ? (
    <img
      className="auth__host-logo"
      src={host.logoUrl}
      alt={host.name}
      data-ink={hasLightInk(host.logoUrl) ? "light" : undefined}
    />
  ) : (
    <span className="auth__host-name">{host.name}</span>
  );
}

/**
 * The card pages outside a workspace (an AI app asking to act for the person, a computer's pairing code) on the same
 * launch stage as sign-in: the logo on top, their card as the glass column over the night (auth.css).
 */
export function CenteredLayout({ narrow, children }: { narrow?: boolean; children: ReactNode }) {
  return (
    <LaunchStage
      className="auth auth--card"
      top={
        <span className="auth__logo">
          <Logo size={24} />
        </span>
      }
    >
      <main className={narrow ? "center__card center__card--narrow" : "center__card"}>{children}</main>
    </LaunchStage>
  );
}
