import { Button, Chip, ProviderLogo } from "@cyryx-orbit/ui";
import { useTranslation } from "react-i18next";
import { usePhoneStores } from "@/lib/phone-apps";

/**
 * A button per phone store (`usePhoneStores`): a link to the app's page where it is live, otherwise disabled with
 * "Soon", so the place to get the app is always shown and never a page that doesn't exist.
 */
export function PhoneStoreButtons() {
  const { t } = useTranslation();
  return (
    <>
      {usePhoneStores().map((s) =>
        s.href ? (
          <Button key={s.id} asChild size="sm">
            <a href={s.href} target="_blank" rel="noopener noreferrer">
              <ProviderLogo id={s.mark} size="xs" />
              {t(s.label)}
            </a>
          </Button>
        ) : (
          <Button key={s.id} size="sm" disabled>
            <ProviderLogo id={s.mark} size="xs" />
            {t(s.label)}
            <Chip icon="lock">{t("common.soon")}</Chip>
          </Button>
        ),
      )}
    </>
  );
}
