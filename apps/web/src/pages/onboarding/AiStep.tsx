import { type Agent, type Me, type OrgSummary, useComputerSetup } from "@cyryx-orbit/client";
import { standingActive } from "@cyryx-orbit/client/lib/billing";
import { isHandheld } from "@cyryx-orbit/client/lib/machines";
import { type AiChoice, gateDims, planOffSystem } from "@cyryx-orbit/client/lib/no-ai";
import { can } from "@cyryx-orbit/client/lib/permissions";
import { isRightHand } from "@cyryx-orbit/client/lib/right-hand";
import { appPairsWith } from "@cyryx-orbit/client/lib/server";
import { Button } from "@cyryx-orbit/ui";
import { type ReactNode, useEffect } from "react";
import { useTranslation } from "react-i18next";
import { usePlanGates } from "@/components/ai/ConnectAiSteps";
import { ConnectChoices } from "@/components/arrival/ConnectChoices";
import { ConnectAiProvider, type ConnectAiRequest, useConnectAi } from "@/components/connect-ai-context";
import { useDesktopAppPublished } from "@/components/devices/parts";
import { OrgProvider, useOrg } from "@/components/org-context";
import { useDesktopHere } from "@/hooks/useDesktopHere";
import { inDesktopApp } from "@/lib/desktop";
import { publicOrigin } from "@/lib/public-origin";
import { detectedPlan, KeplerGuide } from "./KeplerGuide";
import "@/components/devices/browser-offer.css";

/*
 * The onboarding's Connect an AI step (ADR 0162, amended by ADR 0264's addendum of 2026-11-27), right after the plan:
 * the arrival's choices as flat rows (ADR 0160), each opening the same Connect dialog as anywhere in the app for the
 * right hand and the first agent. The step is answered by the data (every agent ready or waiting), never by the dialog
 * closing, so a connect made in another tab moves it on too.
 */

/** Asked again this often while the choices show: this page opens no socket, so no event says a plan can sign in. */
const GATES_POLL_MS = 5000;

/**
 * What the step and the column beside it need from the workspace's shell, which this page is outside of: the
 * workspace and the person (`useOrg`), and the Connect dialog. Mounted only on this step.
 */
export function AiHost({ org, me, children }: { org: OrgSummary; me: Me; children: ReactNode }) {
  return (
    <OrgProvider org={org} me={me}>
      {/* No socket here: the dialog reads its status, computers and plans again as the step does. The workspace's
          pages open only after this step, so the dialog never leaves for one. */}
      <ConnectAiProvider poll={GATES_POLL_MS} settingUp>
        {children}
      </ConnectAiProvider>
    </OrgProvider>
  );
}

/**
 * The dialog a pick opens. For the team (the right hand and the others), Connect for the whole team on the card picked
 * (`start`), the key's included (ADR 0160 addendum, ADR 0162). The right hand alone is its own dialog, on the card
 * picked too.
 */
export function connectRequest(choice: AiChoice, agentIds: readonly string[]): ConnectAiRequest {
  const [first, ...rest] = agentIds;
  if (first === undefined || rest.length > 0) return { agentIds: [...agentIds], start: choice };
  return { agentId: first, start: choice };
}

/**
 * The step's body: the choices (ADR 0160), each opening the same Connect dialog as anywhere in the app, for the right
 * hand and the first agent alike. Its ways out ("Connect later", which asks first) are the box's footer, the page's;
 * every agent thinking moves the page on to the photo. `agents`: the right hand first, then the others.
 */
export function AiStep({
  orgId,
  agents,
  ready = false,
  verifying = false,
  statusFailed = false,
  checkStatus,
  onConnected,
}: {
  orgId: string;
  agents: readonly Agent[];
  ready?: boolean;
  verifying?: boolean;
  statusFailed?: boolean;
  checkStatus?: () => void;
  /**
   * What the dialog connected ("Claude"): the photo names it. Not the card picked, since the dialog's Back leads to
   * every other choice.
   */
  onConnected?: (choice: AiChoice) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const connect = useConnectAi();
  const ids = agents.map((a) => a.id);
  // A plan's mark dims while it can't sign in (no computer yet, or the Cloud's still being prepared after paying):
  // read again while the choices show, the computer's setup too (the dialog reads the same), so they light up alone.
  // Read for the first agent other than the right hand, which never has a computer (ADR 0160 addendum), as the
  // dialog reads it; the right hand alone reads its own.
  const reader = agents.find((a) => !isRightHand(a)) ?? agents[0];
  const gates = usePlanGates(orgId, reader?.id, GATES_POLL_MS);
  const setup = useComputerSetup(orgId, true, GATES_POLL_MS);
  // Keep the existing provider choices and pairing consent. Never replace an assigned computer.
  const authorized = connect?.authorized;
  const here = useDesktopHere();
  const { retry } = gates;
  useEffect(() => {
    if (authorized) retry();
  }, [authorized, retry]);
  const detected = ready ? undefined : detectedPlan(gates, reader?.id);
  const offerComputer =
    !authorized &&
    !ready &&
    !!here &&
    setup.data?.mode === "pair" &&
    gates.view !== undefined &&
    !gates.view?.computer &&
    standingActive(org.standing) &&
    !org.deletion &&
    can(org, "pair_computers") &&
    !isHandheld(navigator.userAgent);
  return (
    <>
      <KeplerGuide
        lead={agents.find(isRightHand)}
        reader={reader}
        ready={ready}
        verifying={verifying && !ready}
        computer={gates.view?.computer}
        authorized={authorized}
        detected={detected}
        preparing={gates.catching || gates.gateOf("claude").state === "preparing"}
        failed={gates.failed || statusFailed}
        retry={() => {
          retry();
          checkStatus?.();
        }}
      />
      {offerComputer && connect?.pairComputer && <LocalOption pair={connect.pairComputer} />}
      <ConnectChoices
        detected={detected}
        mayAddKey={can(org, "manage_credentials")}
        dims={(c) => reader !== undefined && gateDims(gates.gateOf(c))}
        offSystem={(c) => (reader !== undefined ? planOffSystem(t, gates.gateOf(c)) : null)}
        onPick={(choice) => connect?.open({ ...connectRequest(choice, ids), ...(onConnected ? { onConnected } : {}) })}
      />
    </>
  );
}

function LocalOption({ pair }: { pair: (local?: boolean) => void }) {
  const { t } = useTranslation();
  const here = useDesktopHere();
  const published = useDesktopAppPublished();
  const direct = here && !inDesktopApp() && appPairsWith(publicOrigin()) && published.mine;
  const device = here?.target === "darwin" ? "Mac" : here?.target === "windows" ? "PC" : t("install.quick.computer");
  return (
    <div className="orbit-setup-option">
      <div className="orbit-setup-option__copy">
        <strong>{t("devices.browser.localTitle")}</strong>
        <span>{direct ? t("install.quick.directHint") : t("devices.browser.localHint")}</span>
      </div>
      <Button size="sm" icon="computer" onClick={() => pair(Boolean(direct))}>
        {direct ? t("install.quick.direct", { device }) : t("devices.browser.pair")}
      </Button>
    </div>
  );
}
