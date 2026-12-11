import type { AgentGroup, TeamAgent } from "@cyryx-orbit/client";
import { appearanceStyle, PlanMeter, RoleMark } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar, PersonAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { lookOf } from "@/lib/look";
import { planMeterText, usageShown } from "@/lib/plan-usage";
import { AgentNow, SectorMark, useTeamLookups } from "./shared";

/**
 * Constellation, Crew's first view (ADR 0148): every agent as a card with its face large, what it does now, who answers
 * for it and, for whoever sees budgets, how much of its month it has used. Each card opens the agent's page.
 */
export function TeamConstellation({ team, groups }: { team: { agents: TeamAgent[] }; groups: AgentGroup[] }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const look = useTeamLookups(groups);
  const meterText = planMeterText(t, i18n.language);
  const agents = team.agents.filter((a) => !look.isKepler(a)).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <ul className="team-stars" aria-label={t("team.view.constellation")}>
      {agents.map((a, i) => {
        const sector = look.sectorOf(a.id);
        const listed = look.dir.agentById.get(a.id);
        const used = listed?.budgetUsedPercent;
        // On a plan its account's limits, the budget only once it spent through the API this month (ADR 0063 §5):
        // a plan costs nothing per call, so its budget reads 0% however hard the agent works.
        const shown = usageShown(listed?.brain, used ?? 0);
        const role = a.ownerRoleId ? look.dir.roleById.get(a.ownerRoleId) : undefined;
        const style = { ...appearanceStyle(lookOf(a)), "--i": Math.min(i, 12) } as CSSProperties;
        return (
          <li key={a.id} className="team-star" style={style} data-busy={a.busy || undefined}>
            <Link
              to="/org/$orgId/agents/$agentId"
              params={{ orgId: org.id, agentId: a.id }}
              className="team-star__link"
            >
              <span className="team-star__face">
                <AgentAvatar agentId={a.id} name={a.name} size="xl" presence />
              </span>
              <span className="team-star__name">{a.name}</span>
              <span className="team-star__role muted">{a.role || `@${a.handle}`}</span>
              <span className="team-star__now">
                <AgentNow agent={a} />
              </span>
            </Link>
            <span className="team-star__facts">
              <span className="team-who">
                {a.ownerRoleId ? (
                  role && <RoleMark color={role.color} icon={role.icon} size={18} />
                ) : a.ownerUserId ? (
                  <PersonAvatar id={a.ownerUserId} name={look.personName(a.ownerUserId)} size="xs" />
                ) : null}
                <span className="team-star__owner">
                  {a.ownerRoleId || a.ownerUserId ? look.ownerName(a.ownerUserId, a.ownerRoleId) : t("team.noOwner")}
                </span>
              </span>
              {sector && (
                <span className="team-sector">
                  <SectorMark group={sector} />
                  {sector.name}
                </span>
              )}
            </span>
            {shown.plan && (
              <PlanMeter
                compact
                className="team-star__plan"
                usage={shown.plan.usage}
                text={meterText}
                label={shown.plan.account}
              />
            )}
            {typeof used === "number" && shown.budget && (
              <span className="team-star__fuel">
                <span className="team-star__fuel-label muted">
                  {t("team.fuel")}
                  <b>{Math.round(used)}%</b>
                </span>
                <span className="team-star__bar" aria-hidden="true" data-high={used >= 80 || undefined}>
                  <span style={{ width: `${Math.min(100, Math.max(0, used))}%` }} />
                </span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
