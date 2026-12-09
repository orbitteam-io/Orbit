import {
  type BrainAnswer,
  type BrainNote,
  type BrainNoteScope,
  type BrainPeriod,
  type BrainTopic,
  citedParts,
  constellation,
  keys,
  noteHost,
  noteLine,
  topicKindKey,
  useAskBrain,
  useBrainBrief,
  useBrainGraph,
  useBrainNotes,
  useCaptureNote,
  useDeleteNote,
  useUpdateNote,
} from "@cyryx-orbit/client";
import { relativeTime } from "@cyryx-orbit/client/lib/format";
import { useQueryClient } from "@tanstack/react-query";
import { openBrowserAsync } from "expo-web-browser";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, Pressable, RefreshControl, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import Svg, { Circle, Line, Text as SvgText } from "react-native-svg";
import {
  Button,
  Card,
  Chip,
  EmptyState,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  haptics,
  SearchField,
  Segmented,
  SkeletonList,
  Text,
  useReducedMotion,
  useToast,
} from "@/ui";
import { confirmAction } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useErrorToast, useOrgId, usePullRefresh } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { TextArea } from "../shared/TextArea";

type Tab = "notes" | "ask" | "map";

const STAR: Record<BrainTopic["kind"], string> = { topic: "#8fb0ff", person: "#ffc27a", project: "#7fe0b0" };

/**
 * The Second Brain on the phone (ADR 0310): keep a note, the day's or the week's brief, the notes with their topics,
 * Ask with its sources, and the map of topics as stars. Imports stay on the web, where the files are.
 */
export function BrainScreen() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("notes");
  const [topic, setTopic] = useState<BrainTopic | null>(null);
  const orgId = useOrgId();
  const qc = useQueryClient();
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: keys.brain(orgId) }));
  return (
    <PushedLargeTitle
      title={t("secondBrain.title")}
      grouped
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
    >
      <View style={styles.in}>
        <Text variant="subhead" tone="muted">
          {t("secondBrain.subtitle")}
        </Text>
        <Segmented
          wide
          value={tab}
          onChange={(key) => setTab(key as Tab)}
          items={[
            { key: "notes", label: t("secondBrain.tabs.notes") },
            { key: "ask", label: t("secondBrain.tabs.ask") },
            { key: "map", label: t("secondBrain.tabs.map") },
          ]}
        />
        {tab === "notes" && <NotesTab topic={topic} onTopic={setTopic} />}
        {tab === "ask" && <AskTab />}
        {tab === "map" && (
          <MapTab
            onTopic={(picked) => {
              setTopic(picked);
              setTab("notes");
            }}
          />
        )}
      </View>
    </PushedLargeTitle>
  );
}

function NotesTab({ topic, onTopic }: { topic: BrainTopic | null; onTopic: (topic: BrainTopic | null) => void }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const [q, setQ] = useState("");
  const words = useDeferredValue(q.trim());
  const notes = useBrainNotes(orgId, { q: words || undefined, topicId: topic?.id });
  const list = notes.data?.pages.flatMap((p) => p.notes) ?? [];
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <Capture />
      <Brief />
      <SearchField value={q} onChangeText={setQ} placeholder={t("secondBrain.search")} />
      {topic && (
        <View style={styles.filter}>
          <Chip label={t("secondBrain.filterTopic", { name: topic.name })} />
          <Button variant="text" size="sm" label={t("secondBrain.clearTopic")} onPress={() => onTopic(null)} />
        </View>
      )}
      {notes.isLoading ? (
        <SkeletonList rows={4} />
      ) : notes.isError && !notes.data ? (
        <LoadFailed onRetry={() => void notes.refetch()} />
      ) : list.length === 0 ? (
        words || topic ? (
          <EmptyState size="inline" title={t("secondBrain.noMatch")} />
        ) : (
          <EmptyState
            size="panel"
            icon="sparkle"
            title={t("secondBrain.empty.title")}
            subtitle={t("secondBrain.empty.text")}
          />
        )
      ) : (
        <GroupedList>
          {list.map((note) =>
            open === note.id ? (
              <NoteOpen key={note.id} note={note} onClose={() => setOpen(null)} onTopic={onTopic} />
            ) : (
              <GroupedRow
                key={note.id}
                label={note.title || t(`secondBrain.noteKind.${note.kind}`)}
                labelLines={2}
                sub={noteSub(t, note)}
                onPress={() => setOpen(note.id)}
              />
            ),
          )}
        </GroupedList>
      )}
      {notes.hasNextPage && (
        <Button
          variant="secondary"
          size="sm"
          label={t("secondBrain.more")}
          loading={notes.isFetchingNextPage}
          onPress={() => void notes.fetchNextPage()}
        />
      )}
    </>
  );
}

const noteSub = (t: ReturnType<typeof useTranslation>["t"], note: BrainNote) => {
  const line = noteLine(note);
  const host = noteHost(note);
  const parts = [line !== note.title ? line : "", host ?? "", note.topics.map((x) => x.name).join(" · ")];
  return parts.filter(Boolean).join("\n") || t(`secondBrain.via.${note.via}`);
};

function Capture() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const failed = useErrorToast();
  const capture = useCaptureNote(orgId);
  const [text, setText] = useState("");
  const [scope, setScope] = useState<BrainNoteScope>("personal");
  const keep = () => {
    const body = text.trim();
    if (!body || capture.isPending) return;
    capture.mutate(
      { body, scope, via: "phone" },
      {
        onSuccess: () => {
          haptics.success();
          setText("");
          toast({
            title: t(scope === "team" ? "secondBrain.capture.savedTeam" : "secondBrain.capture.saved"),
            icon: "check",
          });
        },
        onError: failed,
      },
    );
  };
  return (
    <Card style={styles.card}>
      <TextArea
        value={text}
        onChangeText={setText}
        placeholder={t("secondBrain.capture.placeholder")}
        accessibilityLabel={t("secondBrain.capture.label")}
        minHeight={64}
      />
      <View style={styles.bar}>
        <View style={styles.grow}>
          <Segmented
            wide="fit"
            value={scope}
            onChange={(key) => setScope(key as BrainNoteScope)}
            items={[
              { key: "personal", label: t("secondBrain.scope.personal") },
              { key: "team", label: t("secondBrain.scope.team") },
            ]}
          />
        </View>
        <Button
          variant="primary"
          size="sm"
          label={t("secondBrain.capture.keep")}
          disabled={!text.trim()}
          loading={capture.isPending}
          onPress={keep}
        />
      </View>
    </Card>
  );
}

function Brief() {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const [period, setPeriod] = useState<BrainPeriod>("day");
  const brief = useBrainBrief(orgId, period, i18n.language);
  const lines = brief.data?.lines ?? [];
  return (
    <Card style={styles.card}>
      <View style={styles.bar}>
        <Text variant="cardTitle">{t("secondBrain.brief.label")}</Text>
        <Segmented
          wide="fit"
          value={period}
          onChange={(key) => setPeriod(key as BrainPeriod)}
          items={[
            { key: "day", label: t("secondBrain.brief.day") },
            { key: "week", label: t("secondBrain.brief.week") },
          ]}
        />
      </View>
      {brief.isLoading ? (
        <SkeletonList rows={2} />
      ) : lines.length === 0 ? (
        <Text variant="subhead" tone="muted">
          {t("secondBrain.brief.empty")}
        </Text>
      ) : (
        lines.map((line) => (
          <View key={`${line.kind}-${line.text}-${line.notes.map((n) => n.id).join()}`} style={styles.briefLine}>
            <Text variant="caption" tone="faint">
              {t(`secondBrain.brief.kinds.${line.kind}`)}
            </Text>
            <Text variant="body">
              {line.text ||
                (line.kind === "new"
                  ? t("secondBrain.brief.newPlain", { count: line.notes.length })
                  : t("secondBrain.brief.backPlain"))}
              {line.notes.length > 0 && !line.text ? ` ${line.notes.map((n) => n.title).join(" · ")}` : ""}
            </Text>
          </View>
        ))
      )}
    </Card>
  );
}

function NoteOpen({
  note,
  onClose,
  onTopic,
}: {
  note: BrainNote;
  onClose: () => void;
  onTopic: (topic: BrainTopic) => void;
}) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const c = useColors();
  const toast = useToast();
  const failed = useErrorToast();
  const update = useUpdateNote(orgId);
  const remove = useDeleteNote(orgId);
  return (
    <Animated.View
      entering={useReducedMotion() ? undefined : FadeIn}
      style={[styles.open, { backgroundColor: c.raised }]}
    >
      <Pressable accessibilityRole="button" onPress={onClose}>
        <Text variant="cardTitle">{note.title || t(`secondBrain.noteKind.${note.kind}`)}</Text>
      </Pressable>
      <Text variant="caption" tone="faint">
        {t(`secondBrain.via.${note.via}`)} · {relativeTime(t, i18n.language, note.createdAt)}
      </Text>
      {note.summary ? <Text variant="body">{note.summary}</Text> : null}
      {note.body ? (
        <Text variant="subhead" tone="ink2">
          {note.body}
        </Text>
      ) : null}
      {note.topics.length > 0 && (
        <View style={styles.tags}>
          {note.topics.map((topic) => (
            <Pressable
              key={topic.id}
              accessibilityRole="button"
              onPress={() => onTopic({ ...topic, scope: note.scope, notes: 0 })}
            >
              <Chip label={topic.name} />
            </Pressable>
          ))}
        </View>
      )}
      <View style={styles.acts}>
        {note.url ? (
          <Button
            variant="secondary"
            size="sm"
            label={t("secondBrain.note.openLink")}
            onPress={() => {
              const url = note.url;
              if (url) void openBrowserAsync(url).catch(() => Linking.openURL(url));
            }}
          />
        ) : null}
        {note.mine && (
          <Button
            variant="secondary"
            size="sm"
            label={t(note.scope === "team" ? "secondBrain.note.moveMine" : "secondBrain.note.moveTeam")}
            loading={update.isPending}
            onPress={() =>
              update.mutate(
                { id: note.id, scope: note.scope === "team" ? "personal" : "team" },
                {
                  onSuccess: () =>
                    toast({
                      title: t(note.scope === "team" ? "secondBrain.note.movedMine" : "secondBrain.note.movedTeam"),
                      icon: "check",
                    }),
                  onError: failed,
                },
              )
            }
          />
        )}
        {note.canEdit && (
          <Button
            variant="ghost"
            size="sm"
            danger
            label={t("secondBrain.note.delete")}
            onPress={() =>
              confirmAction({
                title: t("secondBrain.note.deleteTitle"),
                text: t("secondBrain.note.deleteText"),
                action: t("secondBrain.note.delete"),
                cancel: t("secondBrain.note.cancel"),
                onConfirm: () =>
                  remove.mutate(note.id, {
                    onSuccess: () => {
                      onClose();
                      toast({ title: t("secondBrain.note.deleted"), icon: "check" });
                    },
                    onError: failed,
                  }),
              })
            }
          />
        )}
      </View>
    </Animated.View>
  );
}

function AskTab() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const failed = useErrorToast();
  const ask = useAskBrain(orgId);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<BrainAnswer | null>(null);
  const send = () => {
    const words = question.trim();
    if (!words || ask.isPending) return;
    ask.mutate({ question: words }, { onSuccess: setAnswer, onError: failed });
  };
  const reason =
    answer?.reason === "nothing"
      ? t("secondBrain.ask.none")
      : answer?.reason === "no_ai"
        ? t("secondBrain.ask.noAi")
        : answer?.reason === "busy"
          ? t("secondBrain.ask.busy")
          : null;
  return (
    <>
      <Card style={styles.card}>
        <TextArea
          value={question}
          onChangeText={setQuestion}
          placeholder={t("secondBrain.ask.placeholder")}
          accessibilityLabel={t("secondBrain.ask.label")}
          minHeight={64}
        />
        <Text variant="footnote" tone="muted">
          {t("secondBrain.ask.hint")}
        </Text>
        <Button
          variant="primary"
          size="md"
          wide
          label={ask.isPending ? t("secondBrain.ask.thinking") : t("secondBrain.ask.button")}
          disabled={!question.trim()}
          loading={ask.isPending}
          onPress={send}
        />
      </Card>
      {answer && !ask.isPending && (
        <Animated.View entering={FadeIn}>
          {answer.answer ? (
            <Card style={styles.card}>
              <Text variant="body">
                {citedParts(answer.answer)
                  .map((part) => (typeof part === "string" ? part : `[${part}]`))
                  .join("")}
              </Text>
            </Card>
          ) : null}
          {reason ? (
            <Text variant="subhead" tone="muted">
              {reason}
            </Text>
          ) : null}
          {answer.sources.length > 0 && (
            <>
              <GroupedHeader>{t("secondBrain.ask.sources")}</GroupedHeader>
              <GroupedList>
                {answer.sources.map((note, i) => (
                  <GroupedRow
                    key={note.id}
                    label={`${i + 1}. ${note.title || t(`secondBrain.noteKind.${note.kind}`)}`}
                    labelLines={2}
                    sub={noteSub(t, note)}
                  />
                ))}
              </GroupedList>
            </>
          )}
        </Animated.View>
      )}
    </>
  );
}

function MapTab({ onTopic }: { onTopic: (topic: BrainTopic) => void }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const graph = useBrainGraph(orgId);
  const { width } = useWindowDimensions();
  const w = Math.max(280, width - 32);
  const h = Math.round(w * 1.1);
  const sky = useMemo(() => (graph.data ? constellation(graph.data, w, h) : null), [graph.data, w, h]);
  if (graph.isLoading) return <SkeletonList rows={3} />;
  if (graph.isError && !graph.data) return <LoadFailed onRetry={() => void graph.refetch()} />;
  if (!sky || sky.stars.length === 0)
    return (
      <EmptyState
        size="panel"
        icon="sparkle"
        title={t("secondBrain.map.label")}
        subtitle={t("secondBrain.map.empty")}
      />
    );
  return (
    <>
      <View style={[styles.sky, { width: w, height: h }]}>
        <Svg width={w} height={h} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {sky.links.map((l) => (
            <Line
              key={`${l.from.topic.id}-${l.to.topic.id}`}
              x1={l.from.x}
              y1={l.from.y}
              x2={l.to.x}
              y2={l.to.y}
              stroke="#9fb4ff"
              strokeOpacity={0.3}
              strokeWidth={0.6 + l.weight * 1.6}
            />
          ))}
          {sky.stars.map((s) => (
            <Circle
              key={`g-${s.topic.id}`}
              cx={s.x}
              cy={s.y}
              r={s.r * 2.2}
              fill={STAR[s.topic.kind]}
              fillOpacity={0.18}
            />
          ))}
          {sky.stars.map((s) => (
            <Circle
              key={s.topic.id}
              cx={s.x}
              cy={s.y}
              r={s.r}
              fill={STAR[s.topic.kind]}
              stroke="#ffffff"
              strokeOpacity={0.7}
            />
          ))}
          {sky.stars.map((s) => (
            <SvgText
              key={`t-${s.topic.id}`}
              x={s.x}
              y={s.y + s.r + 14}
              fill="#e6ecff"
              fontSize={12}
              fontWeight="600"
              textAnchor="middle"
            >
              {s.topic.name}
            </SvgText>
          ))}
        </Svg>
        {sky.stars.map((s) => (
          <Pressable
            key={`p-${s.topic.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${s.topic.name}, ${t(topicKindKey(s.topic.kind))}, ${t("secondBrain.topics.notes", { count: s.topic.notes })}`}
            onPress={() => {
              haptics.selection();
              onTopic(s.topic);
            }}
            style={[styles.starHit, { left: s.x - 22, top: s.y - 22 }]}
          />
        ))}
      </View>
      <Text variant="footnote" tone="muted">
        {t("secondBrain.map.legend")}
      </Text>
    </>
  );
}

const styles = StyleSheet.create({
  in: { paddingHorizontal: 16, paddingTop: 4, gap: 16, paddingBottom: 32 },
  card: { padding: 16, gap: 12 },
  bar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  grow: { flexShrink: 1 },
  filter: { flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" },
  briefLine: { gap: 2 },
  open: { padding: 16, gap: 8 },
  tags: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  acts: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 4 },
  sky: { borderRadius: 24, overflow: "hidden", backgroundColor: "#070b16", alignSelf: "center" },
  starHit: { position: "absolute", width: 44, height: 44, borderRadius: 22 },
});
