import type { Agent } from "@cyryx-orbit/client";
import { useAiStatus, useAuthConfig, useCatalog, useNotifications } from "@cyryx-orbit/client";
import { standingActive } from "@cyryx-orbit/client/lib/billing";
import { firstName, joinNames } from "@cyryx-orbit/client/lib/format";
import { agentGrammar } from "@cyryx-orbit/client/lib/grammar";
import { planLabel, planOfAccount } from "@cyryx-orbit/client/lib/no-ai";
import { allItems } from "@cyryx-orbit/client/lib/notifications";
import { providerLabel } from "@cyryx-orbit/client/lib/providers";
import { isRightHand, rightHandOf } from "@cyryx-orbit/client/lib/right-hand";
import { connectorName } from "@cyryx-orbit/client/lib/scopes";
import { firstRunRowState } from "@cyryx-orbit/client/lib/setup-checklist";
import { isPersonal, modeKey } from "@cyryx-orbit/client/lib/workspace-mode";
import { Button, Dialog, Icon, OrbitBodies, Spinner } from "@cyryx-orbit/ui";
import { useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { BillingLinkButton } from "@/components/BillingLinkButton";
import { useConnectAi } from "@/components/connect-ai-context";
import { ChromeOffer } from "@/components/devices/ChromeOffer";
import { useFirstRun } from "@/components/FirstRun";
import { useInviteDialog } from "@/components/invite/InviteDialog";
import { useOrg } from "@/components/org-context";
import { useFirstRunPowers } from "@/components/Standing";
import { useAgentThinks } from "@/hooks/useAgentThinks";
import { useDirectory } from "@/hooks/useDirectory";
import { useNow } from "@/hooks/useNow";
import { TYPED_VALUES } from "@/i18n";
import { welcomeSeenKey } from "@/lib/arrival";
import { type FirstDelivery, useFirstDelivery } from "@/lib/first-delivery";
import { usePaidPlan } from "@/lib/paid-return";
import { usePlanOffer } from "@/lib/plan-offer";
import { storage } from "@/lib/storage";
import { openQuestions } from "@/lib/workspace-ux";
import { type Scene, WelcomeArt, type WelcomeStep, whoOf } from "./WelcomeArt";
import "./welcome-wizard.css";

/*
 * The welcome wizard (ADR 0160, addendum of 2026-11-26): once, right after the onboarding, seven short steps on what
 * the workspace is, each under its picture (`WelcomeArt`), with its title and text, an optional guided tour and a shortcut to the first-run actions.
 * The last step is the right hand's first-run list as the data has it, and the beta line. The first agent's first
 * delivery, started in the background when the onboarding connected its AI, leads that list: ready, or still being
 * made; the main button then leads to its conversation.
 */

const STEPS: readonly WelcomeStep[] = ["hello", "computer", "channels", "wiki", "memory", "routines", "ready"];

const byAge = (a: Agent, b: Agent) => a.createdAt.localeCompare(b.createdAt);

/**
 * The wizard. `onDone(true)`: the person went on ("Get started", Esc, a press outside), so the arrival's hand-off
 * follows (Connect an AI, ADR 0160 §2); `onDone(false)`: a row of the last step took them somewhere of its own.
 */
export function WelcomeWizard({ onDone, replay = false }: { onDone: (handOff: boolean) => void; replay?: boolean }) {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const feedback = useAuthConfig().data?.feedback === true;
  // Remember an explicit preference for skipping the tour on this browser, never across users.
  const tourKey = `orbit.welcome.quick.${me.user.id}`;
  const [quick] = useState(() => !replay && storage.get(tourKey) === "1");
  const [at, setStep] = useState(quick ? STEPS.length - 1 : 0);
  const [direction, setDirection] = useState<"forward" | "back">("forward");
  const setAt = (next: number) => {
    setDirection(next < at ? "back" : "forward");
    setStep(next);
  };
  const [returnTo, setReturnTo] = useState<number | null>(quick ? 0 : null);
  const go = useRef<HTMLButtonElement>(null);
  const lead = rightHandOf(dir.agents);
  // The person's own first agent: someone who doesn't own the workspace hears of its AI on the last step.
  const own = dir.agents.filter((a) => !isRightHand(a) && a.ownerUserId === me.user.id).sort(byAge)[0];
  const board = useBoard(lead, own, (then) => {
    onDone(false);
    then();
  });
  const delivery = useFirstDelivery();
  const feed = useNotifications(org.id, "waiting");
  const now = useNow(delivery ? 5000 : false);
  const question = delivery ? openQuestions(allItems(feed.data), now).get(delivery.agent.id) : undefined;
  const openDelivery = () => {
    if (!delivery) return;
    if (question) {
      void navigate({ to: "/org/$orgId/notifications", params: { orgId: org.id }, search: { open: question.id } });
    } else {
      void navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId: org.id, agentId: delivery.agent.id } });
    }
    onDone(false);
  };
  const preview = useContext(OrbitBodies);
  const navigate = useNavigate();
  // Once it is on screen, never again for this person here: a reload or the same address asks for nothing.
  useEffect(() => {
    if (!replay && !dir.loading) storage.set(welcomeSeenKey(me.user.id, org.id), "1");
  }, [dir.loading, me.user.id, org.id, replay]);
  // Its pictures are the workspace's own agents: nothing until they are known.
  if (dir.loading) return null;

  const personal = isPersonal(org);
  const first = firstName(me.user.name);
  const mine = dir.agents.filter((a) => !isRightHand(a) && a.ownerUserId === me.user.id).sort(byAge);
  const scene: Scene = {
    lead: whoOf(lead),
    star: whoOf(mine[0] ?? lead),
    mine: mine.slice(0, 2).map(whoOf),
    me: { id: me.user.id, name: me.user.name, first },
    org: org.name,
    role: mine[0]?.role.trim() ?? "",
    personal,
  };
  const left = board.rows.filter((r) => !r.done).length;
  const readyText = !board.ready
    ? ""
    : board.ownNoAi && own
      ? t("arrival.welcome.ready.noAi", agentGrammar(own.name))
      : left === 0
        ? t(modeKey(org, "arrival.welcome.ready.none"))
        : lead
          ? t("common.joinSentences", {
              a: t("arrival.welcome.ready.left", { count: left }),
              b: t("arrival.welcome.ready.later", agentGrammar(lead.name)),
            })
          : t("arrival.welcome.ready.left", { count: left });
  const words: Record<WelcomeStep, { title: string; text: string }> = {
    hello: {
      title: first
        ? t(modeKey(org, "arrival.welcome.hello.title"), { org: org.name, first })
        : t(modeKey(org, "arrival.welcome.hello.titleNoName"), { org: org.name }),
      text: t(modeKey(org, "arrival.welcome.hello.text")),
    },
    computer: { title: t("arrival.welcome.computer.title"), text: t("arrival.welcome.computer.text") },
    channels: {
      title: t(modeKey(org, "arrival.welcome.channels.title")),
      text: t(modeKey(org, "arrival.welcome.channels.text")),
    },
    wiki: {
      title: t(modeKey(org, "arrival.welcome.wiki.title"), { org: org.name }),
      text: t(modeKey(org, "arrival.welcome.wiki.text")),
    },
    memory: { title: t("arrival.welcome.memory.title"), text: t("arrival.welcome.memory.text") },
    routines: { title: t("arrival.welcome.routines.title"), text: t("arrival.welcome.routines.text") },
    ready: { title: t("arrival.welcome.ready.title"), text: readyText },
  };
  const step = STEPS[at] ?? "hello";
  const last = at === STEPS.length - 1;
  const { title, text } = words[step];
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onDone(true)}
      title={title}
      closeLabel={t("common.close")}
      width={600}
      bare
      // The primary route starts at the first-run summary. The longer tour stays optional.
      initialFocus={go}
      className="arrival wiz"
      // Its own backdrop: the page blurred under the sky's dither, so the tour is all there is to look at.
      scrimClassName="wiz-scrim"
    >
      {/* Decorative: the words under it say the same. Keyed, so each step's picture plays from its start. */}
      <div key={step} className="wiz__art" data-direction={direction} data-step={step} aria-hidden="true" inert>
        <WelcomeArt step={step} s={scene} />
      </div>
      <div className="wiz__main" aria-live="polite">
        <div className="wiz__body">
          <span
            className="wiz__dots"
            role="img"
            aria-label={t("arrival.welcome.stepOf", { n: at + 1, total: STEPS.length })}
          >
            {STEPS.map((s, n) => (
              <i key={s} data-on={n === at ? "" : undefined} data-done={n < at ? "" : undefined} />
            ))}
          </span>
          <div key={step} className="wiz__panel" data-direction={direction}>
            <p className="wiz__title">{title}</p>
            {text && <p className="wiz__text">{text}</p>}
            {step === "hello" && delivery && (
              <button
                className="kg-delivery"
                type="button"
                onClick={openDelivery}
                data-state={question ? "ask" : delivery.state}
              >
                <span role="status">
                  <strong className="ac-iconline">
                    <AgentAvatar
                      agentId={delivery.agent.id}
                      name={delivery.agent.name}
                      size="sm"
                      framed={false}
                      state={!question && delivery.state === "working" ? "writing" : undefined}
                    />
                    {t(
                      question
                        ? "install.kepler.waiting"
                        : delivery.state === "check"
                          ? "install.kepler.checkDelivery"
                          : delivery.state === "working"
                            ? "install.kepler.working"
                            : "install.kepler.answered",
                      { name: delivery.agent.name },
                    )}
                  </strong>
                  {!question && delivery.summary && <span className="kg-summary">{delivery.summary}</span>}
                  <span>{t(question ? "install.kepler.review" : "install.kepler.open")}</span>
                </span>
                <Icon name="chevronRight" size={16} />
              </button>
            )}
            {step === "computer" && <ChromeOffer welcome />}
            {last && (
              <>
                {board.ready && (board.rows.length > 0 || delivery) && (
                  <Board rows={board.rows} delivery={delivery} waiting={!!question} />
                )}
                <p className="wiz-betaline ac-iconline">
                  <Icon name="bolt" size={16} />
                  <span>
                    <b>{t("arrival.welcome.ready.beta")}</b>{" "}
                    {/* Asking for feedback only where there is a form to send it. */}
                    {feedback
                      ? t("common.joinSentences", {
                          a: t("arrival.welcome.ready.betaText"),
                          b: t("arrival.welcome.ready.feedback", { where: t("feedback.open") }),
                        })
                      : t("arrival.welcome.ready.betaText")}
                  </span>
                </p>
              </>
            )}
          </div>
        </div>
      </div>
      <div className="wiz__foot">
        <span className="wiz__acts">
          {!last && at > 0 && (
            <Button
              variant="ghost"
              onClick={() => {
                setReturnTo(at);
                setAt(STEPS.length - 1);
                go.current?.focus();
              }}
            >
              {t("install.quick.fast")}
            </Button>
          )}
          {at === 0 && (
            <Button
              variant="ghost"
              onClick={() => {
                if (!replay) storage.remove(tourKey);
                setAt(1);
                go.current?.focus();
              }}
            >
              {t("install.quick.tour")}
            </Button>
          )}
          {at > 0 && (
            <Button
              onClick={() => {
                if (!replay && returnTo === 0) storage.remove(tourKey);
                setAt(returnTo ?? at - 1);
                setReturnTo(null);
                go.current?.focus();
              }}
            >
              {t("common.back")}
            </Button>
          )}
          <Button
            ref={go}
            variant="primary"
            kbd={["↵"]}
            onClick={() => {
              if (at === 0) {
                if (!replay) storage.set(tourKey, "1");
                setReturnTo(0);
                setAt(STEPS.length - 1);
                return;
              }
              if (!last) return setAt(at + 1);
              // The first delivery's conversation: the wizard closes over it, no hand-off after.
              if (delivery) return openDelivery();
              onDone(true);
            }}
          >
            {at === 0
              ? t("install.quick.fast")
              : !last
                ? t("arrival.welcome.next")
                : question
                  ? t("install.kepler.review")
                  : delivery
                    ? t(
                        delivery.state === "done" && !preview
                          ? "arrival.welcome.ready.delivery.see"
                          : "arrival.welcome.ready.delivery.open",
                      )
                    : t("arrival.welcome.start")}
          </Button>
        </span>
      </div>
    </Dialog>
  );
}

/* ---------- the last step's list: the right hand's first run, as the data has it ---------- */

interface BoardRow {
  key: "plan" | "ai" | "people" | "apps";
  done: boolean;
  /** Opens with the plan: said, with no button. */
  dim: boolean;
  text: string;
  action: ReactNode;
}

/**
 * What the team still lacks to start, read from the same facts as the right hand's first-run card (`useFirstRun`,
 * ADR 0162) so both say the same: the plan, an AI, people and apps, each done or with its way there. Its rows are the
 * workspace owners' (the card's own rule); anyone else gets only their own first agent's AI while it has none (`own`,
 * `ownNoAi`). `leave`: the wizard closes, then the row's way runs.
 */
function useBoard(lead: Agent | undefined, own: Agent | undefined, leave: (then: () => void) => void) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const powers = useFirstRunPowers();
  const run = useFirstRun(lead);
  const thinks = useAgentThinks(lead);
  const status = useAiStatus(org.id);
  const catalog = useCatalog();
  const billingUrl = useAuthConfig().data?.billingUrl;
  const bought = usePaidPlan(org.id, org.standing);
  const named = usePlanOffer(i18n.language, { key: bought?.plan, enabled: Boolean(bought?.plan) });
  const connect = useConnectAi();
  const invite = useInviteDialog();
  const rows: BoardRow[] = [];
  if (!lead) return { ready: run.ready, rows, ownNoAi: false };
  const state = (s: "ai" | "people" | "apps") => firstRunRowState(s, { done: run.done, held: run.held });
  const button = (label: string, then: () => void) => (
    <Button size="sm" onClick={() => leave(then)}>
      {label}
    </Button>
  );

  // Only where Orbit sells plans (a billing service): waiting for the first one, the way to it; in force, it
  // says so by the name this tab bought it under when it knows one. A lapsed plan's hold has its own banner.
  if (powers.owner && billingUrl) {
    if (powers.waitsForPlan)
      rows.push({
        key: "plan",
        done: false,
        dim: false,
        text: t(modeKey(org, "arrival.welcome.ready.rows.planTodo")),
        action: powers.pay ? (
          <BillingLinkButton orgId={org.id} from="hold" size="sm">
            {t("arrival.welcome.ready.rows.planAction")}
          </BillingLinkButton>
        ) : null,
      });
    else if (standingActive(org.standing))
      rows.push({
        key: "plan",
        done: true,
        dim: false,
        text: named.offer?.name
          ? t("arrival.welcome.ready.rows.plan", { plan: named.offer.name })
          : t("arrival.welcome.ready.rows.planAny"),
        action: null,
      });
  }

  if (run.steps.includes("ai")) {
    const s = state("ai");
    const label = aiName(t, lead, thinks?.mark);
    rows.push({
      key: "ai",
      done: s === "done",
      dim: s === "afterPlan",
      text:
        s === "done"
          ? label
            ? t("arrival.welcome.ready.rows.ai", { label })
            : t("arrival.welcome.ready.rows.aiAny")
          : t("arrival.welcome.ready.rows.aiTodo"),
      // For the whole team, as the card's row: no one agent named, so the dialog offers them all.
      action:
        s === "open" && connect
          ? button(t("arrival.welcome.ready.rows.aiAction"), () =>
              connect.open({ agentIds: [lead.id, ...run.team.map((a) => a.id)] }),
            )
          : null,
    });
  }

  // Someone who doesn't own the workspace has none of the owners' rows; their own first agent with no AI to think
  // with is said, with Connect for it (ADR 0264 addendum), as the owners' AI row offers it for the team.
  const ownAi = own ? status.data?.agents.find((a) => a.agentId === own.id)?.state : undefined;
  const ownNoAi = !run.steps.includes("ai") && own !== undefined && ownAi === "no_ai";
  if (ownNoAi && own) {
    const agentId = own.id;
    rows.push({
      key: "ai",
      done: false,
      dim: false,
      text: t("arrival.welcome.ready.rows.aiTodo"),
      action: connect ? button(t("arrival.welcome.ready.rows.aiAction"), () => connect.open({ agentId })) : null,
    });
  }

  if (run.steps.includes("people")) {
    const s = state("people");
    const invited = run.invited.length;
    rows.push({
      key: "people",
      done: s === "done",
      dim: s === "afterPlan",
      text:
        s !== "done"
          ? t("arrival.welcome.ready.rows.peopleTodo")
          : run.members > 1
            ? t("arrival.welcome.ready.rows.people", { count: run.members })
            : invited > 0
              ? t("arrival.welcome.ready.rows.invited", { count: invited })
              : t("arrival.welcome.ready.rows.peopleNone"),
      action: s === "open" && invite ? button(t("arrival.welcome.ready.rows.peopleAction"), () => invite.open()) : null,
    });
  }

  if (run.steps.includes("apps")) {
    const s = state("apps");
    const defs = catalog.data?.connectors ?? [];
    const apps = [
      ...new Set(
        run.connections.flatMap((c) => {
          const def = defs.find((d) => d.id === c.connector);
          return def ? [connectorName(t, def)] : [];
        }),
      ),
    ];
    rows.push({
      key: "apps",
      done: s === "done",
      dim: s === "afterPlan",
      text:
        s !== "done"
          ? t(modeKey(org, "arrival.welcome.ready.rows.appsTodo"))
          : apps.length > 0
            ? t("arrival.welcome.ready.rows.apps", { apps: joinNames(apps, t), count: apps.length })
            : t("arrival.welcome.ready.rows.appsNone"),
      action:
        s === "open"
          ? button(
              t("arrival.welcome.ready.rows.appsAction"),
              () => void navigate({ to: "/org/$orgId/connectors", params: { orgId: org.id } }),
            )
          : null,
    });
  }
  return {
    ready:
      run.ready &&
      !named.loading &&
      (run.steps.includes("apps") ? catalog.isSuccess : true) &&
      (own ? status.data !== undefined || status.isError : true),
    rows,
    ownNoAi,
  };
}

/**
 * What the team thinks with, as people say it ("Claude"): a plan's own name on a plan, else the maker of the API it
 * runs on; null when unknown.
 */
function aiName(t: TFunction, agent: Agent, mark: string | null | undefined): string | null {
  const brain = agent.brain;
  if (brain && brain.kind !== "model")
    return planLabel(t, planOfAccount({ kind: brain.kind, provider: brain.provider ?? null }));
  return mark ? providerLabel(mark) : null;
}

function Board({ rows, delivery, waiting }: { rows: BoardRow[]; delivery: FirstDelivery | null; waiting: boolean }) {
  const { t } = useTranslation();
  const who = delivery ? agentGrammar(delivery.agent.name) : null;
  // A reply can report a blocker. Keep its summary and open the DM without claiming success.
  const responded = useContext(OrbitBodies) && delivery?.state === "done";
  return (
    <ul className="wiz-board">
      {delivery && who && (
        // The first delivery, first: its agent's face (live: writing while it works), what it is, then a quiet line.
        <li className="wiz-board__delivery" data-state={waiting ? "ask" : responded ? "replied" : delivery.state}>
          <span className="wiz-board__face">
            <AgentAvatar agentId={delivery.agent.id} name={delivery.agent.name} size="xs" />
          </span>
          <span className="wiz-board__text">
            <span>
              {waiting ? (
                t("install.kepler.waiting", { name: delivery.agent.name })
              ) : delivery.state === "check" ? (
                t("install.kepler.checkDelivery", { name: delivery.agent.name })
              ) : responded ? (
                <Trans
                  i18nKey="notifications.what.answered"
                  values={{ name: delivery.agent.name }}
                  components={{ b: <b /> }}
                  {...TYPED_VALUES}
                />
              ) : (
                t(
                  delivery.state === "done"
                    ? "arrival.welcome.ready.delivery.done"
                    : "arrival.welcome.ready.delivery.working",
                  who,
                )
              )}
            </span>
            <span className="wiz-board__sub">
              {waiting
                ? t("install.kepler.review")
                : delivery.state === "check"
                  ? t("install.kepler.open")
                  : delivery.state === "done"
                    ? delivery.summary
                    : t("arrival.welcome.ready.delivery.workingLine", who)}
            </span>
          </span>
          {!waiting && delivery.state === "working" && <Spinner size={16} />}
        </li>
      )}
      {rows.map((r) => (
        <li key={r.key} data-done={r.done ? "" : undefined} data-dim={r.dim ? "" : undefined}>
          <span className="wiz-board__mark">{r.done && <Icon name="check" size={14} />}</span>
          <span className="wiz-board__text">{r.text}</span>
          {r.action}
        </li>
      ))}
    </ul>
  );
}
