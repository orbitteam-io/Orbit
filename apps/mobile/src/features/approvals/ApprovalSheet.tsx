import {
  ApiError,
  type Approval,
  useApproval,
  useApprovals,
  useChannels,
  useDecideApproval,
} from "@cyryx-orbit/client";
import { approvalLine } from "@cyryx-orbit/client/lib/approval-card";
import { aheadPhase } from "@cyryx-orbit/client/lib/approval-kind";
import { approvalEffects } from "@cyryx-orbit/client/lib/approval-review";
import {
  aheadEndLine,
  alwaysRoutineName,
  approvalDetail,
  approvalDoing,
  approvalWaitsFor,
  requesterDecidesLine,
} from "@cyryx-orbit/client/lib/approval-words";
import { nextLabel } from "@cyryx-orbit/client/lib/format";
import { isPersonal } from "@cyryx-orbit/client/lib/workspace-mode";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOrg } from "@/providers/org";
import {
  Button,
  EmptyState,
  FactStrip,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  HoldButton,
  Locked,
  SCREEN_X,
  SkeletonList,
  Text,
  useToast,
} from "@/ui";
import { OpenItemHead } from "../activity/OpenItem";
import { ExpiryLine } from "../chat/asks";
import { ApprovalTrail } from "../chat/ToolCalls";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useDirectory, useMeId, useNow, useOrgId, useOwnerRoles } from "../shared/hooks";
import { agentLook, genderOf } from "../shared/logic";
import { approvalOwnerOf, ownerNameIn } from "../shared/owner";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { successHaptic } from "../shared/parts";
import { TextArea } from "../shared/TextArea";
import {
  approvalAction,
  approvalRisk,
  approvalSaid,
  approvalTable,
  approvalTraits,
  approveAlwaysHint,
  approveAlwaysLabel,
  approveAlwaysOffered,
  approveAlwaysToast,
  requestFacts,
} from "./logic";
import {
  ApprovalAheadLine,
  ApprovalEmailLetter,
  ApprovalMark,
  ApprovalUndoChip,
  approvalTitleText,
  HeldLine,
  promptRefusal,
  traitKey,
  useApprovalSource,
  useCancelAhead,
  useConnectorNamer,
  useOriginShort,
} from "./parts";
import { useWhenAsks } from "./when-asks";

/** A value longer than this goes under its label, whole, instead of squeezed at the row's end. */
const SHORT_VALUE = 22;
/** The web review's facts strip (ADR 0218, addendum 2026-11-24): where it acts, what it does to the outside, who answers for it. */
function RequestFacts({ approval: a, role }: { approval: Approval; role?: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const source = useApprovalSource(a);
  const mark = <ApprovalMark approval={a} size={14} bare />;
  return <FactStrip facts={requestFacts(t, a, { source: source.name, mark, role, personal: isPersonal(org) })} />;
}

/**
 * A request, from anywhere (deep link `approval/<id>`), on a pushed screen with the system's back (ADR 0218): the
 * asking agent on its sky (`OpenItemHead`), where it was asked and the fuse to its deadline, the action in words as
 * the screen's title with whether it can be undone after it; then the request in groups (why, the service it goes
 * through, the values it runs with, what it affects) and, where its kind allows it, "Aprovar sempre" as a switch for
 * next time. The decision is pinned at the screen's foot: Recusar and Aprovar (held, for high risk). Recusar asks as
 * the cards do: the system's alert with the optional reason on iOS; where alerts take no text (Android) the reason
 * field shows on the screen in answer to the tap (its keyboard up then), with Cancelar and Recusar. The deep link's
 * `refuse` (Android's cards) opens there, the keyboard down until the person taps the field; its Cancelar goes back,
 * as the alert's leaves everything as it was.
 */
export function ApprovalSheet({
  id,
  refuse: startRefusing = false,
  onClose,
}: {
  id: string;
  refuse?: boolean;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const tt = t as unknown as (key: string, options?: Record<string, unknown>) => string;
  const orgId = useOrgId();
  const { org } = useOrg();
  const dir = useDirectory();
  const meId = useMeId();
  const roles = useOwnerRoles();
  const now = useNow();
  const toast = useToast();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const approval = useApproval(orgId, id);
  const known = useApprovals(orgId).data;
  const channels = useChannels(orgId);
  const decide = useDecideApproval(orgId);
  const cancelAhead = useCancelAhead();
  const [refusing, setRefusing] = useState(startRefusing);
  const [reason, setReason] = useState("");
  const [always, setAlways] = useState(false);
  // "Editar antes de enviar" (ADR 0282): the words being rewritten, by field, until sent or canceled.
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  // The decision's height, so the request scrolls clear of it: its line of what approving does may wrap.
  const [dockHeight, setDockHeight] = useState(140);
  const a = approval.data;
  const when = useWhenAsks(a);
  const nameOf = useConnectorNamer({ connector: a?.connector ?? null });
  const agent = a ? dir.agentById.get(a.agentId) : undefined;
  const name = agent?.name ?? "";
  const g = genderOf(name);
  const channel = a ? channels.data?.find((x) => x.id === a.channelId) : undefined;
  const origin = useOriginShort({ origin: a?.origin ?? null });
  const runAt = a?.runAt ? nextLabel(i18n.language, a.runAt) : null;

  /** `withAlways`: "Aprovar sempre", this one and the agent's next ones of its kind; `why`: a refusal's reason. */
  const done = (decision: "approve" | "refuse", withAlways = false, why = reason) => {
    if (!a) return;
    // Only the fields the person changed go: the rest stays the agent's.
    const edits = decision === "approve" && draft ? changedFields(a, draft) : {};
    decide.mutate(
      {
        id: a.id,
        decision,
        ...(withAlways ? { always: true } : {}),
        ...(Object.keys(edits).length ? { edits } : {}),
        ...(decision === "refuse" && why.trim() ? { reason: why.trim() } : {}),
      },
      {
        onSuccess: () => {
          successHaptic();
          toast({
            ...(withAlways
              ? approveAlwaysToast(t, name, alwaysRoutineName(t, a))
              : {
                  title: decision === "approve" ? t("mobile.approval.approved") : t("mobile.approval.refused"),
                  subtitle:
                    decision === "approve"
                      ? runAt
                        ? t("mobile.approval.approvedAhead", { when: runAt })
                        : t(`mobile.approval.approvedSub${g}`, { name })
                      : t(`mobile.approval.refusedSub${g}`, { name }),
                }),
            agentId: a.agentId,
          });
          onClose();
        },
        onError: () => toast({ title: t("mobile.app.failed"), icon: "x" }),
      },
    );
  };

  // Recusar: the system's alert where it takes the reason (iOS), else the field in the sheet.
  const askRefusal = () => {
    if (Platform.OS === "ios") promptRefusal(t, name, (why) => done("refuse", false, why));
    else setRefusing(true);
  };

  let body: ReactNode;
  let decision: ReactNode = null;
  if (!a) {
    body =
      approval.error instanceof ApiError && approval.error.status === 404 ? (
        <EmptyState size="inline" title={t("mobile.approval.notFound")} />
      ) : approval.isError ? (
        <LoadFailed onRetry={() => void approval.refetch()} />
      ) : (
        // Loading: the request's own shape (who asks, what), never a spinner; at the sheet's edges, as a list's rows.
        <View style={styles.bleed}>
          <SkeletonList rows={2} />
        </View>
      );
  } else {
    const pending = a.status === "pending" && new Date(a.expiresAt).getTime() > now;
    const waitsOn = approvalLine([a], known).get(a.id)?.waitsOn;
    const high = approvalRisk(a) === "high";
    const editable = pending && a.canDecide ? (a.editable ?? []) : [];
    const editing = draft !== null && editable.length > 0;
    const blank = editing && Object.values(draft ?? {}).some((v) => v.trim() === "");
    // The owner it was asked under, else its agent's: a person, or a role (ADR 0085, addendum of 2026-11-21), which
    // decides as whoever holds it, unless the request names its own deciders.
    const ownerOf = approvalOwnerOf(a, agent);
    const ownerName = ownerNameIn(ownerOf, dir.memberById, roles);
    const owner = approvalWaitsFor(a, ownerName);
    const holders = !a.approvers?.label && ownerOf.ownerRoleId ? ownerName : undefined;
    const requester = requesterDecidesLine(t, a);
    const said = approvalSaid(a);
    const where = [name, channel ? `#${channel.name}` : null, origin].filter(Boolean).join(" · ");
    // The request's facts: through which service, then the values it runs with, whole.
    const facts = approvalTable(a, Number.POSITIVE_INFINITY, nameOf, true);
    // A built-in tool's action in words; a connector's is in its facts, an email is the letter.
    const detail = !a.connector && !a.email ? approvalDetail(a, i18n.language) : null;
    // Whether it can be undone is the chip after the title, what it does to the outside a fact: the foot keeps the rest.
    const { undo, effect } = approvalEffects(a);
    const traits = approvalTraits(a)
      .filter((tr) => tr !== undo && tr !== effect)
      .map((tr) => t(traitKey(tr, isPersonal(org))));
    const foot = [traits.join(" · "), requester].filter(Boolean).join("\n");
    const who = (
      <View style={styles.who}>
        {/* Who and where, then the action as the screen's title; the agent stands on its sky above (`OpenItemHead`). */}
        <View style={styles.whereRow}>
          <Text variant="footnote" tone="muted" style={styles.shrink}>
            {where || t("mobile.approval.asksYou")}
          </Text>
          {pending ? <ExpiryLine createdAt={a.createdAt} expiresAt={a.expiresAt} /> : null}
        </View>
        {/* The chip on the title's last line while it fits, under the title otherwise. */}
        <View style={styles.titleLine}>
          <Text variant="title2" style={styles.shrink}>
            {approvalTitleText(t, a)}
          </Text>
          <ApprovalUndoChip approval={a} />
        </View>
        <RequestFacts approval={a} role={a.canDecide ? holders : undefined} />
      </View>
    );
    // The decision stays at the screen's foot while the request scrolls under it.
    if (!refusing)
      decision = pending ? (
        a.canDecide ? (
          <>
            {/* What approving lets the agent do, as the web's Aprovar says; "Aprovar sempre" on says it in its row. */}
            {always ? null : (
              <Text variant="footnote" tone="muted" style={styles.note}>
                {a.runAt
                  ? t("approvals.clickNoteAhead", { when: runAt ?? "" })
                  : t("approvals.review.grants", {
                      name: name || t("channel.unknownAgent"),
                      doing: approvalDoing(t, a, i18n.language),
                    })}
              </Text>
            )}
            {editable.length > 0 && !editing ? (
              <Button
                variant="secondary"
                wide
                label={t("approval.edit.start")}
                disabled={decide.isPending}
                onPress={() => setDraft(draftFields(a))}
              />
            ) : null}
            <View style={styles.pair}>
              <View style={styles.half}>
                <Button
                  variant="secondary"
                  wide
                  label={editing ? t("approval.edit.cancel") : t("mobile.approval.refuse")}
                  disabled={decide.isPending}
                  onPress={editing ? () => setDraft(null) : askRefusal}
                />
              </View>
              <View style={styles.half}>
                {high ? (
                  <HoldButton
                    label={editing ? t("approval.edit.hold") : t("mobile.approval.hold")}
                    disabled={decide.isPending || blank}
                    onConfirm={() => done("approve", always)}
                  />
                ) : (
                  <Button
                    variant="primary"
                    wide
                    label={
                      editing
                        ? t("approval.edit.send")
                        : approvalAction(a) === "draft"
                          ? t("approval.approve.draft")
                          : t("mobile.approval.approve")
                    }
                    loading={decide.isPending}
                    disabled={blank}
                    onPress={() => done("approve", always)}
                  />
                )}
              </View>
            </View>
          </>
        ) : (
          <Text variant="small" tone="muted" style={styles.note}>
            {holders
              ? t("mobile.approval.onlyOwnerRole", { role: holders })
              : owner
                ? t("mobile.approval.onlyOwner", { name: owner })
                : t("mobile.approval.onlyAdmins")}
          </Text>
        )
      ) : waitsOn ? (
        // Approved, waiting for a request asked before it: what for, and what moves it.
        <>
          <Text variant="small" tone="muted" style={styles.note}>
            {t("mobile.approval.status.approved")}
          </Text>
          <HeldLine approval={a} waitsOn={waitsOn} />
        </>
      ) : aheadPhase(a) === "scheduled" && runAt ? (
        <>
          <Text variant="small" tone="muted" style={styles.note}>
            {t("mobile.approval.status.scheduled", { when: runAt })}
          </Text>
          {a.canCancel ? (
            <Button
              variant="secondary"
              wide
              label={t("approval.ahead.cancel")}
              loading={cancelAhead.pending}
              onPress={() => cancelAhead.cancel(a.id, onClose)}
            />
          ) : null}
        </>
      ) : (
        <Text variant="small" tone="muted" style={styles.note}>
          {aheadEndLine(t, a) ?? t(`mobile.approval.status.${a.status === "pending" ? "expired" : a.status}`)}
        </Text>
      );
    body = refusing ? (
      <>
        {who}
        <Text variant="small" tone="muted">
          {t("mobile.approval.refuseTitle")}
        </Text>
        <Locked when={decide.isPending}>
          <TextArea
            value={reason}
            onChangeText={setReason}
            placeholder={t(`mobile.approval.whyPlaceholder${g}`, { name })}
            accessibilityLabel={t(`mobile.approval.whyPlaceholder${g}`, { name })}
            // Shown by Recusar in this sheet: the person is already writing. Opened on it: they tap it first.
            autoFocus={!startRefusing}
          />
        </Locked>
        <View style={styles.pair}>
          <View style={styles.half}>
            <Button
              variant="secondary"
              wide
              label={t("mobile.common.cancel")}
              disabled={decide.isPending}
              onPress={startRefusing ? onClose : () => setRefusing(false)}
            />
          </View>
          <View style={styles.half}>
            <Button
              variant="primary"
              wide
              label={t("mobile.approval.refuse")}
              loading={decide.isPending}
              onPress={() => done("refuse")}
            />
          </View>
        </View>
      </>
    ) : (
      <>
        {who}
        {/* The agent's why in plain words, as the web's request: not a row among the facts. */}
        {said ? (
          <Text variant="body" accessibilityLabel={`${t("mobile.approval.sheet.why")}: ${said}`}>
            {said}
          </Text>
        ) : null}
        <ApprovalAheadLine approval={a} />
        {editing && draft ? (
          <Locked when={decide.isPending}>
            <View style={styles.edit}>
              {Object.keys(draft).map((key, i) => (
                <View key={key} style={styles.editField}>
                  <Text variant="footnote" tone="muted">
                    {tt(`approval.edit.field.${key}`, { defaultValue: key })}
                  </Text>
                  <TextArea
                    value={draft[key] ?? ""}
                    onChangeText={(value) => setDraft({ ...draft, [key]: value })}
                    accessibilityLabel={tt(`approval.edit.field.${key}`, { defaultValue: key })}
                    autoFocus={i === 0}
                  />
                  {draft[key]?.trim() === "" ? (
                    <Text variant="footnote" tone="danger">
                      {t("approval.edit.empty")}
                    </Text>
                  ) : null}
                </View>
              ))}
              <Text variant="footnote" tone="muted">
                {t("approval.edit.hint", { name: name || t("channel.unknownAgent") })}
              </Text>
            </View>
          </Locked>
        ) : a.email ? (
          <ApprovalEmailLetter email={a.email} full />
        ) : null}
        {a.status === "approved" && a.edited?.length ? (
          <Text variant="footnote" tone="muted">
            {a.decidedByUserId && a.decidedByUserId === meId
              ? t("approval.edit.editedYou")
              : t("approval.edit.editedSomeone")}
          </Text>
        ) : null}
        {detail || facts.length > 0 ? (
          <View>
            <GroupedHeader>{t("mobile.approval.sheet.request")}</GroupedHeader>
            <GroupedList>
              {detail ? <GroupedRow key="detail" label={detail} labelLines={4} /> : null}
              {facts.map((f) => {
                const label = f.label ?? t("mobile.approval.sheet.service");
                return f.value.length > SHORT_VALUE ? (
                  <GroupedRow key={label} label={label} sub={f.value} subLines={8} />
                ) : (
                  <GroupedRow key={label} label={label} value={f.value} />
                );
              })}
            </GroupedList>
            {foot ? <GroupedFooter>{foot}</GroupedFooter> : null}
          </View>
        ) : foot ? (
          <Text variant="footnote" tone="muted">
            {foot}
          </Text>
        ) : null}
        <ApprovalTrail approval={a} color={agentLook(agent).color} />
        {pending && a.canDecide && (approveAlwaysOffered(a) || when.shown) ? (
          <View>
            <GroupedHeader>{t("mobile.approval.sheet.nextTime")}</GroupedHeader>
            <GroupedList>
              {/* What it covers behind its ⓘ: the sheet ends on its buttons, not on a paragraph. */}
              {approveAlwaysOffered(a) ? (
                <GroupedRow
                  label={approveAlwaysLabel(t, a)}
                  labelLines={2}
                  toggle={always}
                  disabled={decide.isPending}
                  onPress={() => setAlways((on) => !on)}
                  hint={{
                    name: t("common.about", { label: approveAlwaysLabel(t, a) }),
                    text: approveAlwaysHint(t, a, name || t("channel.unknownAgent")),
                  }}
                />
              ) : null}
              {when.shown ? (
                <GroupedRow
                  label={t("approvalsLevel.change")}
                  labelLines={2}
                  chevron
                  disabled={decide.isPending || when.pending}
                  onPress={when.open}
                />
              ) : null}
            </GroupedList>
          </View>
        ) : null}
      </>
    );
  }

  const dock = decision ? (
    <View
      onLayout={(e) => setDockHeight(Math.ceil(e.nativeEvent.layout.height) + 24)}
      style={[styles.dock, { paddingBottom: insets.bottom + 12, backgroundColor: c.grouped, borderColor: c.line }]}
    >
      {decision}
    </View>
  ) : null;
  return (
    <PushedLargeTitle title="" collapsed grouped keyboard bottomInset={dock ? dockHeight : 24} dock={dock}>
      <OpenItemHead agentId={a?.agentId ?? null} grouped />
      <View style={styles.in}>{body}</View>
    </PushedLargeTitle>
  );
}

const styles = StyleSheet.create({
  // The rows' shape runs to the sheet's edges, as a list's rows do, not inside its padding.
  bleed: { marginHorizontal: -SCREEN_X },
  in: { paddingHorizontal: SCREEN_X, paddingTop: 12, gap: 24 },
  // The decision, pinned at the screen's foot over what scrolls.
  dock: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    gap: 8,
    paddingHorizontal: SCREEN_X,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  // The face beside the title alone (never a column beside where and when): those go under, at the sheet's width.
  who: { gap: 8 },
  titleLine: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4 },
  whereRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 8, rowGap: 4 },
  shrink: { flexShrink: 1 },
  pair: { flexDirection: "row", gap: 8 },
  half: { flex: 1 },
  note: { textAlign: "center" },
  edit: { gap: 16 },
  editField: { gap: 6 },
});

/** The agent's words for each field the person may rewrite (`editable`), to start editing from (ADR 0282). */
function draftFields(a: Approval): Record<string, string> {
  const draft: Record<string, string> = {};
  for (const key of a.editable ?? []) {
    const value = a.params[key];
    if (typeof value === "string") draft[key] = value;
  }
  return draft;
}

/** Only what the person changed. */
function changedFields(a: Approval, draft: Record<string, string>): Record<string, string> {
  const changed: Record<string, string> = {};
  for (const [key, value] of Object.entries(draft)) if (value !== a.params[key]) changed[key] = value;
  return changed;
}
