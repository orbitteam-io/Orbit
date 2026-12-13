import { useApi } from "@cyryx-orbit/client";
import { standingActive } from "@cyryx-orbit/client/lib/billing";
import { isHandheld } from "@cyryx-orbit/client/lib/machines";
import { Button, Icon } from "@cyryx-orbit/ui";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import "./browser-offer.css";

const STORE = "https://chromewebstore.google.com/detail/orbit-for-your-browser/hhdlkfpjjcaohfbahcghdihbdibghioo";

/** A link belongs to a person and workspace. It says nothing about this device or which tabs are live. */
export function ChromeOffer({ welcome = false }: { welcome?: boolean }) {
  const { org, me } = useOrg();
  const { t } = useTranslation();
  const api = useApi();
  const available = Boolean(api.chromeLinks && standingActive(org.standing) && !org.deletion);
  const links = useQuery({
    queryKey: ["org", org.id, "chromeLinks", me.user.id],
    queryFn: async () => (await api.chromeLinks?.list(org.id)) ?? [],
    enabled: available,
    retry: false,
    refetchOnWindowFocus: "always",
    meta: { quiet: true },
  });
  if (!available) return null;
  const linked = links.data?.some((link) => link.connected);
  if (welcome && linked) return null;
  const mobile = isHandheld(navigator.userAgent);
  const hint = mobile ? "mobile" : linked ? "linkedHint" : "hint";
  return (
    <section className="orbit-setup-option" aria-label={t("devices.browser.title")}>
      <div className="orbit-setup-option__copy">
        <strong className="ac-iconline">
          <Icon name={linked ? "check" : "globe"} size={16} />
          {t(linked ? "devices.browser.linked" : "devices.browser.title")}
        </strong>
        <span>{t(`devices.browser.${hint}`, { workspace: org.name })}</span>
      </div>
      <div className="orbit-setup-option__actions">
        {linked && (
          <Button asChild size="sm" variant="ghost">
            <a href="/chrome/connect" target="_blank" rel="noopener noreferrer">
              {t("devices.browser.manage")}
            </a>
          </Button>
        )}
        {!mobile && (
          <Button asChild size="sm">
            <a href={STORE} target="_blank" rel="noopener noreferrer">
              {t(linked ? "devices.browser.store" : "devices.browser.add")}
              <Icon name="external" size={14} />
            </a>
          </Button>
        )}
      </div>
    </section>
  );
}
