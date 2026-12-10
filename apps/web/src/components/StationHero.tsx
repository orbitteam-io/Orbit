import { useChannels } from "@cyryx-orbit/client";
import { isRightHand } from "@cyryx-orbit/client/lib/right-hand";
import { Starfield } from "@cyryx-orbit/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { OrgMark } from "@/components/ProfilePhoto";
import { useDirectory } from "@/hooks/useDirectory";

/**
 * The top of Settings › General for a team (ADR 0193): the workspace as a planet in its accent (`--agent`, which
 * changes with the accent at once), its name, and how many people, agents and channels it holds. Facts only, no control.
 */
export function StationHero({ name }: { name: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const channels = useChannels(org.id).data;
  const agents = dir.agents.filter((a) => !isRightHand(a)).length;
  // The counts once the team is in: never "0 people" while it loads or after it failed.
  const facts = [
    ...(dir.loading || dir.failed
      ? []
      : [
          {
            key: "people",
            count: dir.members.length,
            label: t("settings.station.people", { count: dir.members.length }),
          },
          { key: "agents", count: agents, label: t("settings.station.agents", { count: agents }) },
        ]),
    ...(channels
      ? [{ key: "channels", count: channels.length, label: t("settings.station.channels", { count: channels.length }) }]
      : []),
  ];
  return (
    <section className="station" aria-label={t("settings.station.title")}>
      <Starfield stars={36} meteors={false} seed={5} className="station__stars" />
      <span className="station__planet" aria-hidden="true">
        <OrgMark logo={org.logo} name={org.name} size={48} />
      </span>
      <span className="station__name">
        <b>{name}</b>
        <span>{t("settings.station.title")}</span>
      </span>
      <span className="station__facts">
        {facts.map((f) => (
          <span key={f.key} className="station__fact">
            <b>{f.count}</b>
            <span>{f.label}</span>
          </span>
        ))}
      </span>
    </section>
  );
}
