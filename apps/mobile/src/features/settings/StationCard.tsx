import { useChannels, useMembers } from "@cyryx-orbit/client";
import { isRightHand } from "@cyryx-orbit/client/lib/right-hand";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { SCREEN_X, Text, weights } from "@/ui";
import { useColors, useDirectory, useOrgId } from "../shared/hooks";
import { OrgAvatar } from "../shared/OrgAvatar";

/**
 * The top of Settings › General for a team, as on the web (`StationHero`): the workspace as a planet in its accent,
 * its name, and how many people, agents and channels it holds. Facts only.
 */
export function StationCard({ name }: { name: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const orgId = useOrgId();
  const c = useColors();
  const dir = useDirectory();
  const people = useMembers(orgId).data?.length ?? 0;
  const channels = useChannels(orgId).data;
  const agents = dir.agents.filter((a) => !isRightHand(a)).length;
  const facts = [
    { key: "people", count: people, label: t("settings.station.people", { count: people }) },
    { key: "agents", count: agents, label: t("settings.station.agents", { count: agents }) },
    ...(channels
      ? [{ key: "channels", count: channels.length, label: t("settings.station.channels", { count: channels.length }) }]
      : []),
  ];
  return (
    <View
      style={styles.card}
      accessible
      accessibilityLabel={[name, t("settings.station.title"), ...facts.map((f) => `${f.count} ${f.label}`)].join(", ")}
    >
      <View style={styles.top}>
        <View style={[styles.planet, { backgroundColor: c.agent, shadowColor: c.agent }]}>
          <OrgAvatar logo={org?.logo} name={org?.name} accent={org?.accent} size={36} />
          <View style={styles.ring} />
        </View>
        <View style={styles.grow}>
          <Text variant="title" style={styles.name} numberOfLines={2}>
            {name}
          </Text>
          <Text variant="footnote" style={styles.dim}>
            {t("settings.station.title")}
          </Text>
        </View>
      </View>
      <View style={styles.facts}>
        {facts.map((f) => (
          <View key={f.key} style={styles.fact}>
            <Text variant="title" style={[styles.name, styles.num]}>
              {String(f.count)}
            </Text>
            <Text variant="footnote" style={styles.dim}>
              {f.label}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: SCREEN_X,
    marginBottom: 16,
    padding: 16,
    gap: 16,
    borderRadius: 20,
    backgroundColor: "#0b0b14",
    overflow: "hidden",
  },
  top: { flexDirection: "row", alignItems: "center", gap: 16 },
  planet: {
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: "center",
    justifyContent: "center",
    shadowOpacity: 0.6,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 0 },
  },
  ring: {
    position: "absolute",
    left: -12,
    right: -12,
    top: 21,
    height: 14,
    borderRadius: 40,
    borderWidth: 1.5,
    borderColor: "rgba(255,255,255,0.7)",
    transform: [{ rotate: "-14deg" }],
  },
  grow: { flex: 1, minWidth: 0 },
  name: { color: "#fff" },
  num: { fontWeight: weights.semibold, fontVariant: ["tabular-nums"] },
  dim: { color: "rgba(255,255,255,0.66)" },
  facts: { flexDirection: "row", justifyContent: "space-between" },
  fact: { alignItems: "center" },
});
