import { joinNames } from "@cyryx-orbit/client/lib/format";
import { isRightHand } from "@cyryx-orbit/client/lib/right-hand";
import { missingCrew, STANDARD_CREW_TEMPLATE } from "@cyryx-orbit/client/lib/standard-crew";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { AgentAvatar, ListRow } from "@/ui";
import { fullLook } from "../agents/edit";
import { openTeamTemplates } from "../right-hand/TeamTemplates";
import { useDirectory } from "../shared/hooks";
import { Tile } from "../shared/parts";

/** The faces side by side, as the templates' list draws a team. */
const FACE = 22;

/**
 * The standard team offered on Agentes (ADR 0314) while the workspace lacks some of it, as the web's Team page offers
 * it: a row of the list (the members still missing, their faces under the words) that opens the standard team's own
 * template screen, where "Create the team" makes them with Undo in Kepler's chat. The agents already there stay.
 */
export function CrewEntry({ divider = false }: { divider?: boolean }) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const missing = missingCrew(dir.agents.filter((a) => !isRightHand(a)).map((a) => a.name));
  if (dir.loading || missing.length === 0) return null;
  const names = joinNames(
    missing.map((m) => m.name),
    t,
  );
  return (
    <ListRow
      onPress={() => openTeamTemplates(STANDARD_CREW_TEMPLATE)}
      divider={divider}
      accessibilityRole="button"
      accessibilityLabel={[t("team.crewOffer.title"), names].join(", ")}
      leading={<Tile icon="agent" size={52} />}
      title={t("team.crewOffer.title")}
      sub={
        <View style={styles.faces}>
          {missing.map((m) => (
            <AgentAvatar key={m.key} agent={fullLook(m.look)} size={FACE} name={m.name} live={false} />
          ))}
        </View>
      }
      chevron
    />
  );
}

const styles = StyleSheet.create({
  faces: { flexDirection: "row", flexWrap: "wrap", gap: 4, paddingTop: 4 },
});
