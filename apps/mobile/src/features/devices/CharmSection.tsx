import { charmError, cleanCharmCode, useCharms } from "@cyryx-orbit/client/lib/charms";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TextInput, View } from "react-native";
import { Button, GroupedHeader, GroupedList, Text, useTheme } from "@/ui";
import { Gap } from "../settings/parts";

export function CharmSection({ orgId }: { orgId: string }) {
  const { t, i18n } = useTranslation();
  const { colors } = useTheme();
  const [code, update] = useState("");
  const [name, rename] = useState("Orbit Charm");
  const { all, change, error } = useCharms(orgId);
  const field = {
    borderColor: colors.line2,
    borderWidth: 1,
    color: colors.ink,
    borderRadius: 10,
    padding: 12,
    fontSize: 16,
  };
  return (
    <>
      <Gap />
      <GroupedHeader>{t("mobile.app.charm")}</GroupedHeader>
      <GroupedList>
        <View style={{ padding: 16, gap: 12 }}>
          <Text>{t("devices.charm.notice")}</Text>
          <TextInput
            style={field}
            value={name}
            onChangeText={rename}
            accessibilityLabel={t("devices.charm.name")}
            maxLength={48}
          />
          <TextInput
            style={field}
            placeholder={t("devices.charm.code")}
            placeholderTextColor={colors.ink}
            autoCapitalize="characters"
            autoCorrect={false}
            accessibilityLabel={t("devices.charm.code")}
            value={code}
            onChangeText={(s) => update(cleanCharmCode(s))}
          />
          <Button
            variant="primary"
            label={t("devices.charm.pair")}
            disabled={code.length !== 6 || !name.trim() || change.isPending}
            onPress={() => change.mutate({ code, name, language: i18n.language }, { onSuccess: () => update("") })}
          />
          {error ? <Text>{t(charmError(error))}</Text> : null}
          {all.map((item) => (
            <View key={item.id} style={{ gap: 8 }}>
              <Text>
                {item.name} · {new Date(item.expires).toLocaleTimeString(i18n.language)}
              </Text>
              <Button
                variant="secondary"
                label={t("devices.charm.find")}
                disabled={change.isPending}
                onPress={() => change.mutate({ id: item.id, action: "ring" })}
              />
              <Button
                variant="ghost"
                label={t("devices.charm.remove")}
                disabled={change.isPending}
                onPress={() => change.mutate({ id: item.id, action: "remove" })}
              />
            </View>
          ))}
        </View>
      </GroupedList>
    </>
  );
}
