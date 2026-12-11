import {
  type BrainAnswer,
  type BrainNote,
  type BrainNoteScope,
  type BrainPeriod,
  type BrainTopic,
  citedParts,
  keys,
  noteHost,
  noteLine,
  useAskBrain,
  useBrainBrief,
  useBrainNotes,
  useCaptureNote,
  useDeleteNote,
  useMakePage,
} from "@cyryx-orbit/client";
import { relativeTime } from "@cyryx-orbit/client/lib/format";
import { can } from "@cyryx-orbit/client/lib/permissions";
import { useQueryClient } from "@tanstack/react-query";
import { openBrowserAsync } from "expo-web-browser";
import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, Pressable, RefreshControl, StyleSheet, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useOrg } from "@/providers/org";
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
import { router } from "@/ui/navigation";
import { confirmAction } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useErrorToast, useOrgId, usePullRefresh } from "../shared/hooks";
import { PushedLargeTitle } from "../shared/PushedLargeTitle";
import { TextArea } from "../shared/TextArea";

type Tab = "notes" | "ask";

const openPage = (slug: string) => router.push(`/wiki/${encodeURIComponent(slug)}`);

/**
 * The Handbook as the team's second brain on the phone (ADR 0310, addendum of 2026-12-09): My notes (keep a note,
 * the day's or the week's brief, my notes with their topics) and Ask the Handbook, with its pages and notes as
 * sources. The map is the Handbook's own; imports stay on the web, where the files are.
 */
export function BrainScreen({ initialTab = "notes" }: { initialTab?: Tab }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [topic, setTopic] = useState<BrainTopic | null>(null);
  const orgId = useOrgId();
  const qc = useQueryClient();
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: keys.brain(orgId) }));
  return (
    <PushedLargeTitle
      title={t(tab === "ask" ? "secondBrain.ask.label" : "secondBrain.notes.title")}
      grouped
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
    >
      <View style={styles.in}>
        <Segmented
          wide
          value={tab}
          onChange={(key) => setTab(key as Tab)}
          items={[
            { key: "notes", label: t("secondBrain.nav.notes") },
            { key: "ask", label: t("secondBrain.nav.ask") },
          ]}
        />
        <Text variant="subhead" tone="muted">
          {t(tab === "ask" ? "secondBrain.ask.hint" : "secondBrain.notes.subtitle")}
        </Text>
        {tab === "notes" && <NotesTab topic={topic} onTopic={setTopic} />}
        {tab === "ask" && <AskTab />}
      </View>
    </PushedLargeTitle>
  );
}

function NotesTab({ topic, onTopic }: { topic: BrainTopic | null; onTopic: (topic: BrainTopic | null) => void }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const [q, setQ] = useState("");
  const words = useDeferredValue(q.trim());
  const notes = useBrainNotes(orgId, { q: words || undefined, scope: "personal", topicId: topic?.id });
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
  const { org } = useOrg();
  const writes = can(org, "edit_wiki");
  const [text, setText] = useState("");
  const [picked, setScope] = useState<BrainNoteScope>("personal");
  const scope = writes ? picked : "personal";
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
          {writes ? (
            <Segmented
              wide="fit"
              value={scope}
              onChange={(key) => setScope(key as BrainNoteScope)}
              items={[
                { key: "personal", label: t("secondBrain.scope.personal") },
                { key: "team", label: t("secondBrain.scope.team") },
              ]}
            />
          ) : (
            <Text variant="footnote" tone="muted">
              {t("secondBrain.capture.onlyMine")}
            </Text>
          )}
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
      <Text variant="footnote" tone="faint">
        {t(scope === "team" ? "secondBrain.capture.tipTeam" : "secondBrain.capture.tip")}
      </Text>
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
          <View
            key={`${line.kind}-${line.text}-${line.notes.map((n) => n.id).join()}-${line.pages.map((p) => p.slug).join()}`}
            style={styles.briefLine}
          >
            <Text variant="caption" tone="faint">
              {t(`secondBrain.brief.kinds.${line.kind}`)}
            </Text>
            <Text variant="body">
              {line.text ||
                (line.kind === "new"
                  ? line.notes.length
                    ? t("secondBrain.brief.newPlain", { count: line.notes.length })
                    : t("secondBrain.brief.pagesPlain", { count: line.pages.length })
                  : t("secondBrain.brief.backPlain"))}
              {line.notes.length > 0 && !line.text ? ` ${line.notes.map((n) => n.title).join(" · ")}` : ""}
            </Text>
            {line.pages.length > 0 && (
              <View style={styles.tags}>
                {line.pages.map((page) => (
                  <Pressable key={page.slug} accessibilityRole="link" onPress={() => openPage(page.slug)}>
                    <Chip label={page.title} />
                  </Pressable>
                ))}
              </View>
            )}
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
  const makePage = useMakePage(orgId);
  const remove = useDeleteNote(orgId);
  const { org } = useOrg();
  const writes = can(org, "edit_wiki");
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
        {note.mine && note.scope === "personal" && writes && (
          <Button
            variant="secondary"
            size="sm"
            label={t("secondBrain.note.makePage")}
            loading={makePage.isPending}
            onPress={() =>
              makePage.mutate(
                { noteId: note.id },
                {
                  onSuccess: (page) => {
                    onClose();
                    toast({ title: t("secondBrain.note.madePage", { title: page.title }), icon: "check" });
                    openPage(page.slug);
                  },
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
  const reduced = useReducedMotion();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<BrainAnswer | null>(null);
  const send = () => {
    const words = question.trim();
    if (!words || ask.isPending) return;
    ask.mutate({ question: words }, { onSuccess: setAnswer, onError: failed });
  };
  const pages = answer?.pages ?? [];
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
        <Animated.View entering={reduced ? undefined : FadeIn}>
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
          {pages.length > 0 && (
            <>
              <GroupedHeader>{t("secondBrain.ask.pages")}</GroupedHeader>
              <GroupedList>
                {pages.map((page, i) => (
                  <GroupedRow
                    key={page.slug}
                    label={`${i + 1}. ${page.title}`}
                    labelLines={2}
                    sub={page.excerpt || page.folder || t("wiki.root")}
                    chevron
                    onPress={() => openPage(page.slug)}
                  />
                ))}
              </GroupedList>
            </>
          )}
          {answer.sources.length > 0 && (
            <>
              <GroupedHeader>{t("secondBrain.ask.sources")}</GroupedHeader>
              <GroupedList>
                {answer.sources.map((note, i) => (
                  <GroupedRow
                    key={note.id}
                    label={`${pages.length + i + 1}. ${note.title || t(`secondBrain.noteKind.${note.kind}`)}`}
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
});
