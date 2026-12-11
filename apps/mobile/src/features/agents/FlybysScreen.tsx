import {
  type AgentGoal,
  type FlybyCadence,
  type FlybyPass,
  type FlybyTell,
  useDeleteGoal,
  useFlyby,
  useGoals,
  useSaveGoal,
  useSetFlyby,
} from "@cyryx-orbit/client";
import { formatTime, timeLeft, whenAt } from "@cyryx-orbit/client/lib/format";
import type { TFunction } from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, TextInput } from "react-native";
import { fieldText, GROUPED_ROW, GroupedFooter, GroupedHeader, GroupedList, GroupedRow } from "@/ui";
import { router } from "@/ui/navigation";
import { useFailed } from "../routines/hooks";
import { confirmAction, Gap, SettingsPage } from "../settings/parts";
import { useColors, useDirectory, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";

/*
 * An agent's goals and fly-bys on the phone (ADR 0276), as the web's two cards on its Overview: a row on its page
 * opens them; each goal opens a form of its own. Seen by whoever sees the agent's details (the server refuses the
 * rest, and the row isn't drawn); changed by whoever manages its routines (`canManage`).
 */

const GOALS_MAX = 5;
const CAPS = [2, 4, 6, 10];
const CADENCES: FlybyCadence[] = ["daily", "thrice", "hourly"];
const TELLS: FlybyTell[] = ["needs", "acted"];
const MAY_OPTIONS = ["reply", "task", "files", "crew", "email"] as const;

export const openFlybys = (agentId: string) => router.push(`/agent-flybys/${agentId}` as never);
const openGoal = (agentId: string, goalId?: string) =>
  router.push(`/agent-goal/${agentId}${goalId ? `?goal=${goalId}` : ""}` as never);

/** The row on the agent's page: whether its fly-bys run and how many goals it has. Nothing while unreadable. */
export function FlybyRow({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const flyby = useFlyby(orgId, agentId);
  const goals = useGoals(orgId, agentId, flyby.isSuccess);
  if (!flyby.data) return null;
  const count = goals.data?.length ?? 0;
  const sub = [
    flyby.data.on
      ? t(`agentPage.missions.cadence.${flyby.data.cadence}`)
      : flyby.data.pausedReason
        ? pausedLine(t, flyby.data.pausedReason)
        : t("mobile.flybys.off"),
    t("mobile.flybys.goals", { count }),
  ].join(" · ");
  return (
    <GroupedList>
      <GroupedRow icon="flag" label={t("mobile.flybys.title")} sub={sub} chevron onPress={() => openFlybys(agentId)} />
    </GroupedList>
  );
}

/** A fly-by Orbit paused (a plan at its limit, failures in a row): why it waits, never "Off", a person's word. */
const pausedLine = (t: TFunction, reason: string) =>
  t("agentPage.missions.paused", { reason: t(`routines.pausedReason.${reason}`, { defaultValue: "" }) }).replace(
    /:\s*$/,
    "",
  );

const goalSub = (t: TFunction, locale: string, g: AgentGoal) =>
  [
    t(`agentPage.missions.state.${g.state}`),
    g.reading ||
      (g.readAt
        ? t("agentPage.missions.readAt", { when: whenAt(t, locale, g.readAt) })
        : t("agentPage.missions.firstReading")),
  ].join(" · ");

/** A pass's label and line, as the web's trail. */
function passWords(t: TFunction, p: FlybyPass): { label: string; sub: string } {
  const saw = p.changes
    .map((c) => t(`agentPage.missions.changes.${c.kind}`, { count: c.count, label: c.label }))
    .join(" · ");
  if (p.kind === "quiet")
    return { label: t("agentPage.missions.pass.quiet"), sub: t("agentPage.missions.pass.quietDetail") };
  if (p.kind === "capped")
    return { label: t("agentPage.missions.pass.capped"), sub: t("agentPage.missions.pass.cappedDetail") };
  if (p.kind === "acted")
    return {
      label: p.summary || t("agentPage.missions.pass.acted"),
      sub: [saw, p.told ? t("agentPage.missions.pass.told") : ""].filter(Boolean).join(" · "),
    };
  return { label: t(`agentPage.missions.pass.${p.kind}`), sub: saw };
}

export function FlybysScreen({ agentId }: { agentId: string }) {
  const { t, i18n } = useTranslation();
  const locale = i18n.language;
  const orgId = useOrgId();
  const failed = useFailed();
  const name = useDirectory().agentById.get(agentId)?.name ?? "";
  const flyby = useFlyby(orgId, agentId);
  const goals = useGoals(orgId, agentId, flyby.isSuccess);
  const set = useSetFlyby(orgId, agentId);
  const f = flyby.data;
  const title = t("mobile.flybys.title");
  if (!f) return <SettingsPage title={title} subtitle={name} />;
  const edit = f.canManage;
  const change = (patch: Parameters<typeof set.mutate>[0]) => set.mutate(patch, { onError: failed });
  const pick = (label: string, value: string, options: { key: string; label: string }[], save: (k: string) => void) =>
    void pickOne({ title: label, value, options }).then((k) => {
      if (k !== null && k !== value) save(k);
    });
  const list = goals.data ?? [];
  const next = f.on && f.nextAt ? f.nextAt : null;
  return (
    <SettingsPage title={title} subtitle={name} onRefresh={() => Promise.all([flyby.refetch(), goals.refetch()])}>
      <GroupedHeader
        hint={{
          name: t("common.about", { label: t("agentPage.missions.goals") }),
          text: t("agentPage.missions.goalsAbout", { name }),
        }}
      >
        {t("agentPage.missions.goals")}
      </GroupedHeader>
      <GroupedList>
        {list.map((g) => (
          <GroupedRow
            key={g.id}
            icon={g.state === "on" ? "checkc" : g.state === "drift" ? "target" : "clock"}
            label={g.title}
            labelLines={2}
            sub={goalSub(t, locale, g)}
            subLines={2}
            {...(edit ? { chevron: true, onPress: () => openGoal(agentId, g.id) } : {})}
          />
        ))}
        {edit && list.length < GOALS_MAX ? (
          <GroupedRow icon="plus" label={t("agentPage.missions.addGoal")} accent onPress={() => openGoal(agentId)} />
        ) : null}
        {!edit && list.length === 0 ? (
          <GroupedRow label={t("agentPage.missions.noGoals", { name })} labelLines={2} faint />
        ) : null}
      </GroupedList>
      <Gap />
      <GroupedHeader
        hint={{
          name: t("common.about", { label: t("agentPage.missions.flybys") }),
          text: t("agentPage.missions.flybysAbout", { name }),
        }}
      >
        {t("agentPage.missions.flybys")}
      </GroupedHeader>
      <GroupedList>
        <GroupedRow
          label={t("agentPage.missions.flybys")}
          toggle={f.on}
          disabled={!edit}
          onPress={() => change({ on: !f.on })}
        />
        <GroupedRow
          label={t("agentPage.missions.howOften")}
          value={t(`agentPage.missions.cadence.${f.cadence}`)}
          menu={edit}
          disabled={!edit || !f.on}
          onPress={() =>
            pick(
              t("agentPage.missions.howOften"),
              f.cadence,
              CADENCES.map((c) => ({ key: c, label: t(`agentPage.missions.cadence.${c}`) })),
              (k) => change({ cadence: k as FlybyCadence }),
            )
          }
        />
        <GroupedRow
          label={t("agentPage.missions.cap")}
          hint={{
            name: t("common.about", { label: t("agentPage.missions.cap") }),
            text: t("agentPage.missions.capAbout"),
          }}
          value={t("agentPage.missions.capValue", { count: f.cap })}
          menu={edit}
          disabled={!edit || !f.on}
          onPress={() =>
            pick(
              t("agentPage.missions.cap"),
              String(f.cap),
              [...new Set([...CAPS, f.cap])]
                .sort((a, b) => a - b)
                .map((n) => ({ key: String(n), label: t("agentPage.missions.capValue", { count: n }) })),
              (k) => change({ cap: Number(k) }),
            )
          }
        />
        <GroupedRow
          label={t("agentPage.missions.tell")}
          hint={{
            name: t("common.about", { label: t("agentPage.missions.tell") }),
            text: t("agentPage.missions.tellAbout", { name }),
          }}
          value={t(`agentPage.missions.tells.${f.tell}`)}
          menu={edit}
          disabled={!edit || !f.on}
          onPress={() =>
            pick(
              t("agentPage.missions.tell"),
              f.tell,
              TELLS.map((v) => ({ key: v, label: t(`agentPage.missions.tells.${v}`) })),
              (k) => change({ tell: k as FlybyTell }),
            )
          }
        />
      </GroupedList>
      <GroupedFooter>
        {f.on
          ? t("agentPage.missions.today", {
              used: f.thinkingToday,
              cap: f.cap,
              hours: t(`agentPage.missions.hours.${f.cadence}`),
            })
          : f.pausedReason
            ? pausedLine(t, f.pausedReason)
            : t("agentPage.missions.off", { name })}
      </GroupedFooter>
      {next || f.passes.length > 0 ? (
        <>
          <GroupedHeader>{t("mobile.flybys.today")}</GroupedHeader>
          <GroupedList>
            {next ? (
              <GroupedRow
                icon="wait"
                label={t("agentPage.missions.next")}
                sub={timeLeft(t, next) ?? t("common.now")}
                value={formatTime(locale, next)}
              />
            ) : null}
            {f.passes.map((p) => {
              const w = passWords(t, p);
              return (
                <GroupedRow
                  key={p.id}
                  icon={p.kind === "acted" ? "bolt" : p.kind === "failed" ? "x" : "eye"}
                  label={w.label}
                  labelLines={2}
                  {...(w.sub ? { sub: w.sub, subLines: 3 } : {})}
                  value={formatTime(locale, p.at)}
                />
              );
            })}
          </GroupedList>
        </>
      ) : null}
    </SettingsPage>
  );
}

/** A goal's form: what it is, how to know it's on course, what the agent may do on its own; saved with the bar's word. */
export function GoalScreen({ agentId, goalId }: { agentId: string; goalId: string | null }) {
  const { t } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const failed = useFailed();
  const name = useDirectory().agentById.get(agentId)?.name ?? "";
  const goals = useGoals(orgId, agentId);
  const goal = goalId ? (goals.data ?? []).find((g) => g.id === goalId) : undefined;
  if (goalId && !goal) return <SettingsPage title={t("agentPage.missions.editGoal")} subtitle={name} />;
  return (
    <GoalForm
      key={goal?.id ?? "new"}
      agentId={agentId}
      goal={goal ?? null}
      name={name}
      colors={c}
      orgId={orgId}
      failed={failed}
    />
  );
}

function GoalForm({
  agentId,
  goal,
  name,
  colors: c,
  orgId,
  failed,
}: {
  agentId: string;
  goal: AgentGoal | null;
  name: string;
  colors: ReturnType<typeof useColors>;
  orgId: string;
  failed: (e: unknown) => void;
}) {
  const { t } = useTranslation();
  const save = useSaveGoal(orgId, agentId);
  const remove = useDeleteGoal(orgId, agentId);
  const [title, setTitle] = useState(goal?.title ?? "");
  const [measure, setMeasure] = useState(goal?.measure ?? "");
  const [may, setMay] = useState<string[]>(goal?.may ?? []);
  const fixed = MAY_OPTIONS.map((k) => t(`agentPage.missions.mayOptions.${k}`));
  const options = [...fixed, ...(goal?.may ?? []).filter((m) => !fixed.includes(m))];
  const submit = () =>
    save.mutate(
      { ...(goal ? { id: goal.id } : {}), title: title.trim(), measure: measure.trim(), may },
      { onSuccess: () => router.back(), onError: failed },
    );
  const drop = () =>
    goal &&
    confirmAction({
      title: t("agentPage.missions.remove"),
      text: goal.title,
      action: t("agentPage.missions.remove"),
      cancel: t("common.cancel"),
      onConfirm: () => remove.mutate(goal.id, { onSuccess: () => router.back(), onError: failed }),
    });
  return (
    <SettingsPage
      title={goal ? t("agentPage.missions.editGoal") : t("agentPage.missions.newGoal")}
      subtitle={name}
      toolbar
      busy={save.isPending}
      action={{
        label: goal ? t("agentPage.missions.save") : t("agentPage.missions.addGoal"),
        onPress: submit,
        disabled: !title.trim(),
      }}
    >
      <GroupedHeader>{t("agentPage.missions.goal")}</GroupedHeader>
      <GroupedList>
        <TextInput
          value={title}
          onChangeText={setTitle}
          maxLength={140}
          multiline
          placeholder={t("agentPage.missions.goalExample")}
          placeholderTextColor={c.faint}
          accessibilityLabel={t("agentPage.missions.goal")}
          style={[styles.field, fieldText("body"), { color: c.ink }]}
        />
      </GroupedList>
      <GroupedHeader>{t("agentPage.missions.measure")}</GroupedHeader>
      <GroupedList>
        <TextInput
          value={measure}
          onChangeText={setMeasure}
          maxLength={280}
          multiline
          placeholder={t("agentPage.missions.measureExample")}
          placeholderTextColor={c.faint}
          accessibilityLabel={t("agentPage.missions.measure")}
          style={[styles.field, fieldText("body"), { color: c.ink }]}
        />
      </GroupedList>
      <GroupedHeader>{t("agentPage.missions.may", { name })}</GroupedHeader>
      <GroupedList>
        {options.map((o) => (
          <GroupedRow
            key={o}
            label={o}
            checked={may.includes(o)}
            onPress={() => setMay((m) => (m.includes(o) ? m.filter((x) => x !== o) : [...m, o].slice(0, 6)))}
          />
        ))}
      </GroupedList>
      <GroupedFooter>{t("agentPage.missions.safety", { name })}</GroupedFooter>
      {goal ? (
        <>
          <Gap />
          <GroupedList>
            <GroupedRow icon="trash" label={t("agentPage.missions.remove")} danger onPress={drop} />
          </GroupedList>
        </>
      ) : null}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  // A field row of a group, as the brakes' project field.
  field: {
    minHeight: GROUPED_ROW.minHeight,
    paddingHorizontal: GROUPED_ROW.padX,
    paddingVertical: GROUPED_ROW.tallPadY,
  },
});
