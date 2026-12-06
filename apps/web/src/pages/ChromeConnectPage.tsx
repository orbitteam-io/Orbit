import type { ChromeLink } from "@cyryx-orbit/client";
import { useApi, useMe } from "@cyryx-orbit/client";
import { Button } from "@cyryx-orbit/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { AuthShell } from "@/components/AuthLayout";

/**
 * Links the person's own browser to a workspace through Orbit's extension (ADR 0277 §2): the extension opened this
 * page; a click makes the link and its one-time code, and the page moves to `/chrome/connected#code=…`, where the
 * extension reads the code from its own tab list. The person's linked browsers of each workspace are listed, to remove.
 */
export function ChromeConnectPage() {
  const { t } = useTranslation();
  const api = useApi();
  const orgs = useMe().data?.organizations ?? [];
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [links, setLinks] = useState<Record<string, ChromeLink[]>>({});

  useEffect(() => {
    if (!api.chromeLinks) return;
    for (const o of orgs) {
      void api.chromeLinks
        .list(o.id)
        .then((list) => setLinks((all) => ({ ...all, [o.id]: list })))
        .catch(() => {});
    }
  }, [api, orgs]);

  const connect = async (orgId: string) => {
    if (!api.chromeLinks) return;
    setBusy(orgId);
    setFailed(false);
    try {
      const { code } = await api.chromeLinks.create(orgId);
      window.location.replace(`/chrome/connected#code=${encodeURIComponent(code)}`);
    } catch {
      setFailed(true);
      setBusy(null);
    }
  };

  const remove = async (orgId: string, linkId: string) => {
    await api.chromeLinks?.remove(orgId, linkId).catch(() => {});
    setLinks((all) => ({ ...all, [orgId]: (all[orgId] ?? []).filter((l) => l.id !== linkId) }));
  };

  const linked = orgs.flatMap((o) => (links[o.id] ?? []).map((l) => ({ org: o, link: l })));

  return (
    <AuthShell>
      <div className="auth__form">
        <header className="auth__ask">
          <AgentAvatar name="Orbit" size="lg" />
          <div className="auth__bubble" aria-live="polite">
            <h1 className="auth__title">{t("auth.chrome.title")}</h1>
            <p className="auth__lead">{failed ? t("auth.chrome.failed") : t("auth.chrome.lead")}</p>
          </div>
        </header>
        <div className="auth__step">
          {orgs.length === 0 && <p className="auth__lead">{t("auth.chrome.noWorkspace")}</p>}
          {orgs.map((o) => (
            <Button
              key={o.id}
              variant={orgs.length === 1 ? "primary" : "default"}
              size="lg"
              block
              loading={busy === o.id}
              disabled={busy !== null && busy !== o.id}
              onClick={() => void connect(o.id)}
            >
              {t("auth.chrome.connectTo", { name: o.name })}
            </Button>
          ))}
        </div>
        {linked.length > 0 && (
          <div className="auth__step">
            <p className="auth__lead">{t("auth.chrome.linked")}</p>
            {linked.map(({ org, link }) => (
              <div key={link.id} className="ac-actline">
                <span>
                  {link.name || t("auth.chrome.aBrowser")} · {org.name}
                </span>
                <Button variant="link" onClick={() => void remove(org.id, link.id)}>
                  {t("auth.chrome.remove")}
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </AuthShell>
  );
}

/** Where the extension picks its code up (from the address, never from the page). The code leaves the address soon. */
export function ChromeConnectedPage() {
  const { t } = useTranslation();
  useEffect(() => {
    const timer = setTimeout(() => window.history.replaceState(null, "", "/chrome/connected"), 5000);
    return () => clearTimeout(timer);
  }, []);
  return (
    <AuthShell>
      <div className="auth__form">
        <header className="auth__ask">
          <AgentAvatar name="Orbit" size="lg" expression="happy" />
          <div className="auth__bubble" aria-live="polite">
            <h1 className="auth__title">{t("auth.chrome.connected")}</h1>
            <p className="auth__lead">{t("auth.chrome.connectedLead")}</p>
          </div>
        </header>
      </div>
    </AuthShell>
  );
}
