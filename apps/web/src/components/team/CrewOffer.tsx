import { useApplyTeamTemplate } from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import { joinNames } from "@cyryx-orbit/client/lib/format";
import { isRightHand } from "@cyryx-orbit/client/lib/right-hand";
import { missingCrew, STANDARD_CREW_TEMPLATE } from "@cyryx-orbit/client/lib/standard-crew";
import { Button, Card } from "@cyryx-orbit/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { STORAGE_KEYS, storage } from "@/lib/storage";
import { useToast } from "@/lib/toast";

/**
 * The standard team offered to a workspace that lacks some of it (ADR 0314): a workspace made before it, or one whose
 * person archived members. Nothing changes without the press: the members still missing are made as the right hand's
 * team card in the person's DM with it, with Undo, and the agents already there stay as they are. "Not now" hides it in
 * this browser for this workspace.
 */
export function CrewOffer() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const navigate = useNavigate();
  const toast = useToast();
  const apply = useApplyTeamTemplate(org.id);
  const key = `${STORAGE_KEYS.crewOffer}.${org.id}`;
  const [hidden, setHidden] = useState(() => storage.get(key) === "1");
  const names = dir.agents.filter((a) => !isRightHand(a)).map((a) => a.name);
  const missing = missingCrew(names);
  if (hidden || missing.length === 0 || dir.loading) return null;
  const kepler = dir.agents.find(isRightHand);
  const add = () =>
    apply.mutate(
      { templateId: STANDARD_CREW_TEMPLATE, locale: i18n.language },
      {
        onSuccess: (out) => {
          if (out.state !== "created") return toast.show(t("teamPlan.templates.failed"), "error");
          toast.show(t("team.crewOffer.added"));
          if (kepler)
            void navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId: org.id, agentId: kepler.id } });
        },
        onError: (e) => toast.show(errorText(t, e), "error"),
      },
    );
  return (
    <Card className="team-crew">
      <div className="team-crew__faces" aria-hidden="true">
        {missing.map((m) => (
          <span key={m.key} className="team-crew__face">
            <AgentAvatar name={m.name} appearance={m.look} size="md" />
          </span>
        ))}
      </div>
      <div className="team-crew__text">
        <h2>{t("team.crewOffer.title")}</h2>
        <p className="muted">
          {t("team.crewOffer.body", {
            names: joinNames(
              missing.map((m) => m.name),
              t,
            ),
          })}
        </p>
      </div>
      <div className="ac-acts team-crew__acts">
        <Button variant="primary" loading={apply.isPending} onClick={add}>
          {t("team.crewOffer.add")}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            storage.set(key, "1");
            setHidden(true);
          }}
        >
          {t("team.crewOffer.dismiss")}
        </Button>
      </div>
    </Card>
  );
}
