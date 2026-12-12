import { MenuRadioGroup, MenuSub, Segmented } from "@cyryx-orbit/ui";
import { useTranslation } from "react-i18next";
import { PrefRow } from "@/components/NoticePrefs";
import { orbitPalettes, setOrbitPalette, useOrbitPalette } from "@/lib/shell-look";
import "./orbit-palette.css";

export function OrbitPalette({ menu = false }: { menu?: boolean }) {
  const { t } = useTranslation();
  const value = useOrbitPalette();
  if (!value) return null;
  const label = `Orbit · ${t("look.color")}`;
  const options = orbitPalettes.map((color) => {
    const swatch = <span key={color} className="orbit-swatch" data-tone={color} aria-hidden="true" />;
    return { value: color, label: t(`look.colors.${color}`), mark: swatch, leading: swatch };
  });
  return menu ? (
    <MenuSub icon="bulb" label={label}>
      <MenuRadioGroup label={label} value={value} options={options} onValueChange={setOrbitPalette} />
    </MenuSub>
  ) : (
    <PrefRow
      id="account-orbit-palette"
      icon="bulb"
      label={label}
      control={<Segmented size="sm" label={label} value={value} options={options} onValueChange={setOrbitPalette} />}
    />
  );
}
