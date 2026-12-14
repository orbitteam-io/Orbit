import type { Agent, AgentBrain } from "@cyryx-orbit/client";
import { existingAi } from "@cyryx-orbit/client/lib/ai-accounts";
import { ownSignInFor, PLAN_CHOICES, type PlanChoice, planLabel, planOfAccount } from "@cyryx-orbit/client/lib/no-ai";
import { RIGHT_HAND_DEFAULT } from "@cyryx-orbit/client/lib/right-hand";
import { Icon } from "@cyryx-orbit/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import type { PlanGates } from "@/components/ai/ConnectAiSteps";
import { useDevices } from "@/components/devices/queries";
import { ComputerShareSwitch } from "@/components/devices/ShareSwitch";
import { useOrg } from "@/components/org-context";
import { lookOf } from "@/lib/look";
import "./kepler-guide.css";

// Suggest a sign-in only where the provider's own panel can offer it. Never borrow, move, or sign in here.
export function detectedPlan(
  gates: Pick<PlanGates, "view" | "row" | "failed" | "catching" | "gateOf">,
  agentId?: string,
): PlanChoice | undefined {
  const { view, row } = gates;
  if (
    gates.failed ||
    gates.catching ||
    !view?.computer?.online ||
    view.agentId !== agentId ||
    row?.machineId !== view.computer.machineId
  )
    return;
  const accounts = existingAi(view, []).flatMap((item) => {
    if (item.kind !== "account" || item.act !== "use") return [];
    const login = item.choice.login;
    return login.mine && login.shared && login.status === "active" ? [planOfAccount(login)] : [];
  });
  return PLAN_CHOICES.find(
    (c) =>
      c !== "zen" &&
      gates.gateOf(c).state === "ready" &&
      (accounts.includes(c) || (row.mine === true && ownSignInFor(c, view, row))),
  );
}
type Joined = { id: string; name?: string; orgId: string };
export function KeplerGuide({
  lead,
  reader,
  detected,
  authorized,
  computer,
  retry,
  ready,
  failed,
  verifying,
  preparing,
}: {
  lead?: Agent;
  reader?: Agent;
  detected?: PlanChoice;
  authorized?: Joined;
  computer?: AgentBrain["computer"];
  retry: () => void;
  ready: boolean;
  failed: boolean;
  verifying: boolean;
  preparing: boolean;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const id = authorized?.orgId === org.id ? authorized.id : undefined;
  const [attempt, setAttempt] = useState(0);
  const [delayed, setDelayed] = useState(false);
  const waiting = !!id && !(computer?.machineId === id && computer.online);
  const checkKey = waiting || verifying || preparing ? JSON.stringify([id, verifying, attempt]) : null;
  useEffect(() => {
    setDelayed(false);
    if (!checkKey) return;
    const timer = setTimeout(() => setDelayed(true), 15000);
    return () => clearTimeout(timer);
  }, [checkKey]);
  const devices = useDevices(org.id, waiting && !delayed ? 2500 : false, !!id);
  const device = id ? devices.data?.devices.find((d) => d.id === id) : undefined;
  const online =
    !!id &&
    ((computer?.machineId === id && computer.online) ||
      device?.status.kind === "ready" ||
      device?.status.kind === "in_use" ||
      device?.status.kind === "busy");
  const name =
    device?.name ||
    authorized?.name ||
    (computer?.machineId === id ? computer?.name : null) ||
    t("install.quick.computer");
  const offline = computer && !computer.online && (!id || computer.machineId === id) && !online;
  const issue = !ready && (failed || (!!id && devices.isError && !online));
  const pending = !ready && !issue && (verifying || (!!id && !online) || (!id && preparing));
  const late = delayed && pending;
  const line = ready
    ? t("install.kepler.ready")
    : issue
      ? t("install.kepler.failed")
      : verifying
        ? t(late ? "install.kepler.slow" : "install.kepler.verifying")
        : late
          ? t("install.kepler.delayed")
          : pending
            ? t("install.kepler.preparing")
            : offline
              ? t("install.kepler.offline", { name: computer.name })
              : detected && reader
                ? t("install.kepler.verified", { name: reader.name, provider: planLabel(t, detected) })
                : t("install.kepler.choose");
  const state = ready
    ? "ready"
    : issue || late || (offline && !pending)
      ? "retry"
      : pending
        ? "checking"
        : detected || online
          ? "found"
          : "choose";
  const leadName = lead?.name ?? RIGHT_HAND_DEFAULT.name;
  return (
    <>
      <div className="kg-hint" data-state={state}>
        <span className="kg-face" aria-hidden="true">
          <AgentAvatar
            name={leadName}
            appearance={lead ? lookOf(lead) : RIGHT_HAND_DEFAULT.appearance}
            size="sm"
            framed={false}
            state={state === "checking" ? "thinking" : undefined}
            expression={state === "ready" || state === "found" ? "happy" : undefined}
          />
        </span>
        <div role="status" aria-atomic="true" className="kg-copy">
          <strong>
            {leadName}
            {id && <> · {t(online ? "install.kepler.online" : "install.kepler.paired", { name })}</>}
          </strong>
          <span key={state}>{line}</span>
        </div>
        {state === "ready" && <Icon name="check" size={18} />}
        {state === "retry" && (
          <button
            type="button"
            className="ac-link"
            onClick={() => {
              if (id) void devices.refetch();
              setAttempt((a) => a + 1);
              retry();
            }}
          >
            {t("install.kepler.refresh")}
          </button>
        )}
      </div>
      {id && device?.mayManage && (
        <details className="kg-sharing">
          <summary>{t("devices.sharing")}</summary>
          <ComputerShareSwitch machineId={id} />
        </details>
      )}
    </>
  );
}
