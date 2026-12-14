import { Segmented } from "@cyryx-orbit/ui";
import { useTranslation } from "react-i18next";
import { PrefRow } from "@/components/NoticePrefs";
import { ORBI_STYLES, useOrbiStylePreference } from "@/lib/orbi-style";
import "./orbi-style-picker.css";

export function OrbiStylePicker({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const { style, setStyle } = useOrbiStylePreference(userId);
  const label = t("orbiStyle.title");
  const options = ORBI_STYLES.map((value) => ({
    value,
    label: t(`orbiStyle.${value}`),
    mark: <img className="orbi-style-preview" src={`/orbis/${value}/nova-s.webp`} alt="" aria-hidden="true" />,
  }));
  return (
    <PrefRow
      id="account-orbi-style"
      icon="agent"
      label={label}
      hint={t("orbiStyle.help")}
      control={<Segmented size="sm" label={label} value={style} options={options} onValueChange={setStyle} />}
    />
  );
}
