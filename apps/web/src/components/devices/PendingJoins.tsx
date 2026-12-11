import type { DeviceJoinRequest } from "@cyryx-orbit/client";
import { joinFacts } from "@cyryx-orbit/client/lib/devices";
import { computerKind } from "@cyryx-orbit/client/lib/machines";
import { Button, ComputerPortrait } from "@cyryx-orbit/ui";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { DevicePageLinks, JoinRequestDialog } from "./dialogs";
import { useDevices } from "./queries";

/** How often the onboarding asks for computers waiting to join: a terminal waits ten minutes for the answer. */
const PENDING_POLL_MS = 5_000;

/**
 * A computer that ran a connect link waits for "Let it join" wherever its maker is, not only in the dialog that made
 * the link: closed or reloaded, the onboarding has no inbox to find it in, so the ask stays here until it is answered
 * or it expires. The workspace shows the same ask in its inbox (`DeviceNotice`).
 */
export function PendingJoins() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const requests = useDevices(org.id, PENDING_POLL_MS).data?.requests ?? [];
  const [open, setOpen] = useState<DeviceJoinRequest | null>(null);
  const first = requests[0];
  return (
    <>
      {/* On the page's own layer: a step's box moves (and transforms) its content, which would carry a fixed card. On
          the launch stage (the onboarding) inside it, so it takes the stage's own night theme. */}
      {first &&
        open === null &&
        createPortal(
          <aside className="dv-pending" aria-live="polite">
            <div className="ac-faceline">
              <ComputerPortrait kind={computerKind(first.os)} state="online" />
              <span className="dv-connected__text">
                <span className="dv-connected__name ac-captop">
                  {t("devices.request.title", { name: first.name, org: org.name })}
                </span>
                <span className="dv-connected__facts">{joinFacts(t, first)}</span>
              </span>
            </div>
            <span className="ac-acts">
              <Button size="sm" variant="primary" onClick={() => setOpen(first)}>
                {t("devices.request.letJoin")}
              </Button>
            </span>
          </aside>,
          document.querySelector<HTMLElement>(".ls") ?? document.body,
        )}
      {/* The onboarding opens no computer's page yet: the joined dialog ends on Done. */}
      <DevicePageLinks.Provider value={false}>
        <JoinRequestDialog request={open} onClose={() => setOpen(null)} />
      </DevicePageLinks.Provider>
    </>
  );
}
