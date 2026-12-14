import {
  type AgentFlyby,
  type AgentGoal,
  type FlybyCadence,
  type FlybyMode,
  type FlybyPass,
  type FlybyTell,
  useDeleteGoal,
  useFlyby,
  useGoals,
  useSaveGoal,
  useSetFlyby,
} from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import { formatTime, timeLeft, whenAt } from "@cyryx-orbit/client/lib/format";
import {
  Button,
  Card,
  Chip,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  Icon,
  Input,
  Select,
  SettingRow,
  Switch,
  Textarea,
} from "@cyryx-orbit/ui";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { CardHead, useAgentEdit } from "./context";
import "./goals.css";

/*
 * An agent's goals and its fly-bys (ADR 0276): what it keeps working toward, and the passes on a schedule where it looks
 * at what changed, thinking only when something did. Shown to whoever sees the agent's details; changed by whoever
 * manages its routines (`canManage`).
 */

const GOALS_MAX = 5;
const CAPS = [2, 4, 6, 10];
const CADENCES: FlybyCadence[] = ["daily", "thrice", "hourly"];
const MAY_OPTIONS = ["reply", "task", "files", "crew", "email"] as const;

type GoalState = AgentGoal["state"];
const STATE_CHIP: Record<GoalState, { tone: "done" | "waiting" | "neutral"; icon: "check" | "alert" | "clock" }> = {
  on: { tone: "done", icon: "check" },
  drift: { tone: "waiting", icon: "alert" },
  new: { tone: "neutral", icon: "clock" },
};

/** A goal's little orbit: a moon going round, steady on course, wobbling when it drifts, faint before a reading. */
function GoalOrbit({ state }: { state: GoalState }) {
  return (
    <span className={`msn-orbit msn-orbit--${state}`} aria-hidden="true">
      <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
        <ellipse cx="20" cy="20" rx="16" ry="16" className="msn-orbit__path" />
        <circle cx="20" cy="20" r="5" className="msn-orbit__core" />
        <g className="msn-orbit__spin">
          <circle cx="36" cy="20" r="3.2" className="msn-orbit__moon" />
        </g>
      </svg>
    </span>
  );
}

/** Both cards, or nothing for who may not see the agent's details (the API refuses them). */
export function GoalsAndFlybys() {
  const { org } = useOrg();
  const { agent } = useAgentEdit();
  const flyby = useFlyby(org.id, agent.id);
  const goals = useGoals(org.id, agent.id, flyby.isSuccess);
  if (!flyby.data) return null;
  return (
    <>
      <GoalsCard goals={goals.data ?? []} canManage={flyby.data.canManage} />
      <FlybyCard flyby={flyby.data} />
    </>
  );
}

function GoalsCard({ goals, canManage }: { goals: AgentGoal[]; canManage: boolean }) {
  const { t, i18n } = useTranslation();
  const { agent } = useAgentEdit();
  const [editing, setEditing] = useState<AgentGoal | "new" | null>(null);
  const name = agent.name;
  const full = goals.length >= GOALS_MAX;
  return (
    <Card as="section" className="agp-card msn-card" aria-labelledby="ov-goals">
      <CardHead
        id="ov-goals"
        icon="flag"
        title={t("agentPage.missions.goals")}
        hint={{
          name: t("common.about", { label: t("agentPage.missions.goals") }),
          text: t("agentPage.missions.goalsAbout", { name }),
        }}
        action={
          canManage && (
            <Button
              variant="link"
              disabled={full}
              title={full ? t("agentPage.missions.maxGoals") : undefined}
              onClick={() => setEditing("new")}
            >
              {t("agentPage.missions.addGoal")}
            </Button>
          )
        }
      />
      {goals.length === 0 ? (
        <p className="muted">{t("agentPage.missions.noGoals", { name })}</p>
      ) : (
        <ul className="msn-goals">
          {goals.map((g) => (
            <li key={g.id} className={`msn-goal msn-goal--${g.state}`}>
              <GoalOrbit state={g.state} />
              <span className="msn-goal__text">
                <b className="ac-captop">{g.title}</b>
                <span className="msn-goal__reading">
                  {g.reading ||
                    (g.readAt
                      ? t("agentPage.missions.readAt", { when: whenAt(t, i18n.language, g.readAt) })
                      : t("agentPage.missions.firstReading"))}
                </span>
                {g.may.length > 0 && (
                  <span className="msn-goal__may ac-iconline">
                    <Icon name="bolt" size={14} />
                    <span>{t("agentPage.missions.onItsOwn", { list: g.may.join(" · ") })}</span>
                  </span>
                )}
              </span>
              <span className="msn-goal__state ac-captop">
                <Chip tone={STATE_CHIP[g.state].tone} icon={STATE_CHIP[g.state].icon}>
                  {t(`agentPage.missions.state.${g.state}`)}
                </Chip>
                {canManage && (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="edit"
                    aria-label={t("agentPage.missions.editGoal")}
                    onClick={() => setEditing(g)}
                  />
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <GoalDialog
          key={editing === "new" ? "new" : editing.id}
          goal={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </Card>
  );
}

function GoalDialog({ goal, onClose }: { goal: AgentGoal | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { agent } = useAgentEdit();
  const toast = useToast();
  const save = useSaveGoal(org.id, agent.id);
  const remove = useDeleteGoal(org.id, agent.id);
  const [title, setTitle] = useState(goal?.title ?? "");
  const [measure, setMeasure] = useState(goal?.measure ?? "");
  const [may, setMay] = useState<string[]>(goal?.may ?? []);
  const name = agent.name;
  // The fixed choices in this language, plus what a goal already holds in other words.
  const options = [
    ...MAY_OPTIONS.map((k) => t(`agentPage.missions.mayOptions.${k}`)),
    ...(goal?.may ?? []).filter((m) => !MAY_OPTIONS.some((k) => t(`agentPage.missions.mayOptions.${k}`) === m)),
  ];
  const failed = (e: unknown) => toast.show(errorText(t, e, i18n.language), "error");
  const submit = () =>
    save.mutate(
      { id: goal?.id, title: title.trim(), measure: measure.trim(), may },
      { onSuccess: onClose, onError: failed },
    );
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={goal ? t("agentPage.missions.editGoal") : t("agentPage.missions.newGoal")}
      description={t("agentPage.missions.dialogHint", { name })}
      closeLabel={t("common.close")}
      width={520}
    >
      <DialogBody>
        <form
          id="msn-goal-form"
          className="msn-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) submit();
          }}
        >
          <Field label={t("agentPage.missions.goal")}>
            <Input
              value={title}
              maxLength={140}
              placeholder={t("agentPage.missions.goalExample")}
              onChange={(e) => setTitle(e.target.value)}
              autoFocus
            />
          </Field>
          <Field label={t("agentPage.missions.measure")} example={t("agentPage.missions.measureExample")}>
            <Textarea rows={2} value={measure} maxLength={280} onChange={(e) => setMeasure(e.target.value)} />
          </Field>
          <Field label={t("agentPage.missions.may", { name })} group>
            <span className="msn-may">
              {options.map((o) => {
                const on = may.includes(o);
                return (
                  <button
                    type="button"
                    key={o}
                    className={`msn-pill${on ? " is-on" : ""}`}
                    aria-pressed={on}
                    onClick={() => setMay((m) => (on ? m.filter((x) => x !== o) : [...m, o].slice(0, 6)))}
                  >
                    {on && <Icon name="check" size={14} />}
                    {o}
                  </button>
                );
              })}
            </span>
          </Field>
          <p className="msn-note ac-iconline">
            <Icon name="shield" size={16} />
            <span>{t("agentPage.missions.safety", { name })}</span>
          </p>
        </form>
      </DialogBody>
      <DialogFooter>
        {goal && (
          <Button
            variant="danger"
            className="msn-remove"
            loading={remove.isPending}
            onClick={() =>
              remove.mutate(goal.id, {
                onSuccess: () => {
                  toast.show(t("agentPage.missions.removed"));
                  onClose();
                },
                onError: failed,
              })
            }
          >
            {t("agentPage.missions.remove")}
          </Button>
        )}
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" type="submit" form="msn-goal-form" disabled={!title.trim()} loading={save.isPending}>
          {goal ? t("agentPage.missions.save") : t("agentPage.missions.addGoal")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** A pass's two lines: what happened, then what it saw or did. */
function passWords(t: TFunction, p: FlybyPass): { title: string; detail: string } {
  const saw = p.changes
    .map((c) => t(`agentPage.missions.changes.${c.kind}`, { count: c.count, label: c.label }))
    .join(" · ");
  switch (p.kind) {
    case "quiet":
      return { title: t("agentPage.missions.pass.quiet"), detail: t("agentPage.missions.pass.quietDetail") };
    case "capped":
      return { title: t("agentPage.missions.pass.capped"), detail: t("agentPage.missions.pass.cappedDetail") };
    case "acted": {
      const told = p.told ? t("agentPage.missions.pass.told") : "";
      return {
        title: p.summary || t("agentPage.missions.pass.acted"),
        detail: [saw, told].filter(Boolean).join(" · "),
      };
    }
    default:
      return { title: t(`agentPage.missions.pass.${p.kind}`), detail: saw };
  }
}

function FlybyCard({ flyby }: { flyby: AgentFlyby }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const { org } = useOrg();
  const { agent } = useAgentEdit();
  const toast = useToast();
  const set = useSetFlyby(org.id, agent.id);
  const name = agent.name;
  const edit = flyby.canManage;
  const change = (patch: Parameters<typeof set.mutate>[0]) =>
    set.mutate(patch, { onError: (e) => toast.show(errorText(t, e, locale), "error") });
  const next = flyby.on && flyby.nextAt ? flyby.nextAt : null;
  // A fly-by Orbit paused (a plan at its limit, failures in a row) is still on in the person's eyes: say why it
  // waits instead of "Off", which only a person's switch means (`getFlyby` sends `pausedReason` with `on` false).
  const paused = !flyby.on && flyby.pausedReason;
  return (
    <Card as="section" className="agp-card msn-card" aria-labelledby="ov-flyby">
      <CardHead
        id="ov-flyby"
        icon="refresh"
        title={t("agentPage.missions.flybys")}
        hint={{
          name: t("common.about", { label: t("agentPage.missions.flybys") }),
          text: t("agentPage.missions.flybysAbout", { name }),
        }}
        action={
          <Switch
            checked={flyby.on}
            disabled={!edit || set.isPending}
            onCheckedChange={(on) => change({ on })}
            aria-label={t("agentPage.missions.flybys")}
          />
        }
      />
      {!flyby.on && !paused && <p className="muted">{t("agentPage.missions.off", { name })}</p>}
      {paused && (
        <p className="msn-note ac-iconline">
          <Icon name="pause" size={16} />
          <span>
            {t("agentPage.missions.paused", {
              reason: t(`routines.pausedReason.${flyby.pausedReason}`, { defaultValue: "" }),
            }).replace(/:\s*$/, "")}
          </span>
        </p>
      )}
      <div className={`msn-flyby${flyby.on ? "" : " is-off"}`}>
        <SettingRow
          title={t("agentPage.missions.mode")}
          htmlFor="msn-mode"
          hint={{
            name: t("common.about", { label: t("agentPage.missions.mode") }),
            text: t("agentPage.missions.modeAbout", { name }),
          }}
        >
          <Select
            id="msn-mode"
            size="sm"
            value={flyby.mode}
            disabled={!edit}
            onValueChange={(v) => change({ mode: v as FlybyMode })}
            options={(["goals", "check_in"] as const).map((v) => ({
              value: v,
              label: t(`agentPage.missions.modes.${v}`),
            }))}
          />
        </SettingRow>
        <SettingRow title={t("agentPage.missions.howOften")} htmlFor="msn-often">
          <Select
            id="msn-often"
            size="sm"
            value={flyby.cadence}
            disabled={!edit}
            onValueChange={(v) => change({ cadence: v as FlybyCadence })}
            options={CADENCES.map((c) => ({ value: c, label: t(`agentPage.missions.cadence.${c}`) }))}
          />
        </SettingRow>
        <SettingRow
          title={t("agentPage.missions.cap")}
          htmlFor="msn-cap"
          hint={{
            name: t("common.about", { label: t("agentPage.missions.cap") }),
            text: t("agentPage.missions.capAbout"),
          }}
        >
          <Select
            id="msn-cap"
            size="sm"
            value={String(flyby.cap)}
            disabled={!edit}
            onValueChange={(v) => change({ cap: Number(v) })}
            options={[...new Set([...CAPS, flyby.cap])]
              .sort((a, b) => a - b)
              .map((n) => ({ value: String(n), label: t("agentPage.missions.capValue", { count: n }) }))}
          />
        </SettingRow>
        {flyby.mode === "goals" && (
          <SettingRow
            title={t("agentPage.missions.tell")}
            htmlFor="msn-tell"
            hint={{
              name: t("common.about", { label: t("agentPage.missions.tell") }),
              text: t("agentPage.missions.tellAbout", { name }),
            }}
          >
            <Select
              id="msn-tell"
              size="sm"
              value={flyby.tell}
              disabled={!edit}
              onValueChange={(v) => change({ tell: v as FlybyTell })}
              options={(["needs", "acted"] as const).map((v) => ({
                value: v,
                label: t(`agentPage.missions.tells.${v}`),
              }))}
            />
          </SettingRow>
        )}
        {(next || flyby.passes.length > 0) && (
          <ol className="msn-passes">
            {next && (
              <li className="msn-pass msn-pass--next">
                <span className="msn-pass__dot" aria-hidden="true" />
                <span className="msn-pass__t">
                  <b className="ac-captop">{t("agentPage.missions.next")}</b>
                  <span>{timeLeft(t, next) ?? t("common.now")}</span>
                </span>
                <span className="msn-pass__when ac-captop">{formatTime(locale, next)}</span>
              </li>
            )}
            {flyby.passes.map((p) => {
              const w = passWords(t, p);
              return (
                <li key={p.id} className={`msn-pass msn-pass--${p.kind}`}>
                  <span className="msn-pass__dot" aria-hidden="true" />
                  <span className="msn-pass__t">
                    <b className="ac-captop">{w.title}</b>
                    {w.detail && <span>{w.detail}</span>}
                  </span>
                  <span className="msn-pass__when ac-captop">{formatTime(locale, p.at)}</span>
                </li>
              );
            })}
          </ol>
        )}
        <p className="msn-foot ac-iconline">
          <Icon name="coin" size={16} />
          <span>
            {t("agentPage.missions.today", {
              used: flyby.thinkingToday,
              cap: flyby.cap,
              hours: t(`agentPage.missions.hours.${flyby.cadence}`),
            })}
          </span>
        </p>
      </div>
    </Card>
  );
}
