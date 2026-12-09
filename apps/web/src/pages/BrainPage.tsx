import {
  type BrainAnswer,
  type BrainImportSource,
  type BrainNote,
  type BrainNoteScope,
  type BrainPeriod,
  type BrainTopic,
  citedParts,
  constellation,
  IMPORT_ACCEPT,
  IMPORT_SOURCES,
  neighbours,
  noteHost,
  noteLine,
  topicKindKey,
  useAskBrain,
  useBrainBrief,
  useBrainGraph,
  useBrainImports,
  useBrainNote,
  useBrainNotes,
  useBrainTopics,
  useCaptureNote,
  useDeleteImport,
  useDeleteNote,
  useImportNotes,
  useRewriteBrainBrief,
  useUpdateNote,
} from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import { relativeTime } from "@cyryx-orbit/client/lib/format";
import { messagePath } from "@cyryx-orbit/client/lib/message-links";
import {
  Button,
  Chip,
  Dialog,
  DialogBody,
  DialogFooter,
  EmptyState,
  Field,
  GroupHeading,
  Icon,
  type IconName,
  PageHeader,
  SearchField,
  Segmented,
  Tabs,
  Textarea,
  Toolbar,
} from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useDeferredValue, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import "./brain.css";

export type BrainTab = "notes" | "ask" | "map" | "import";
type ScopeFilter = "all" | BrainNoteScope;

const KIND_ICON: Record<BrainNote["kind"], IconName> = {
  note: "note",
  link: "link",
  message: "message",
  file: "file",
  voice: "mic",
  email: "mail",
  import: "download",
};

/**
 * The Second Brain (ADR 0310): what a person keeps, organized on its own into topics, people and projects. Notes
 * (keep, the brief, the list), Ask (an answer from the notes, with its sources), Map (the constellation) and Import.
 */
export function BrainPage({ tab: initial = "notes" }: { tab?: BrainTab }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<BrainTab>(initial);
  const [topic, setTopic] = useState<BrainTopic | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const showTopic = (picked: BrainTopic) => {
    setTopic(picked);
    setTab("notes");
  };
  return (
    <div className="page brain">
      <PageHeader title={t("secondBrain.title")} meta={t("secondBrain.subtitle")} />
      <div className="tabs-bar">
        <Tabs
          value={tab}
          onValueChange={setTab}
          label={t("secondBrain.title")}
          items={[
            { value: "notes", label: t("secondBrain.tabs.notes") },
            { value: "ask", label: t("secondBrain.tabs.ask") },
            { value: "map", label: t("secondBrain.tabs.map") },
            { value: "import", label: t("secondBrain.tabs.import") },
          ]}
        >
          {null}
        </Tabs>
      </div>
      {tab === "notes" && <NotesTab topic={topic} onTopic={setTopic} onOpen={setOpen} />}
      {tab === "ask" && <AskTab onOpen={setOpen} />}
      {tab === "map" && <MapTab onTopic={showTopic} />}
      {tab === "import" && <ImportTab />}
      <NoteDialog noteId={open} onClose={() => setOpen(null)} onTopic={showTopic} />
    </div>
  );
}

function NotesTab({
  topic,
  onTopic,
  onOpen,
}: {
  topic: BrainTopic | null;
  onTopic: (topic: BrainTopic | null) => void;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<ScopeFilter>("all");
  const words = useDeferredValue(q.trim());
  const notes = useBrainNotes(org.id, {
    q: words || undefined,
    scope: scope === "all" ? undefined : scope,
    topicId: topic?.id,
  });
  const list = notes.data?.pages.flatMap((p) => p.notes) ?? [];
  const filtered = !!words || scope !== "all" || !!topic;
  return (
    <div className="brain__notes">
      <div className="brain__main">
        <CaptureBox />
        <BriefCard onOpen={onOpen} />
        <Toolbar
          search={
            <SearchField
              aria-label={t("secondBrain.search")}
              placeholder={t("secondBrain.search")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onClear={() => setQ("")}
              clearLabel={t("filters.clearSearch")}
            />
          }
          actions={
            <Segmented
              value={scope}
              onValueChange={setScope}
              label={t("secondBrain.scope.label")}
              options={[
                { value: "all", label: t("secondBrain.scope.all") },
                { value: "personal", label: t("secondBrain.scope.mine") },
                { value: "team", label: t("secondBrain.scope.team") },
              ]}
            />
          }
        />
        {topic && (
          <div className="brain__filter ac-actline">
            <Chip icon={topicIcon(topic.kind)}>{t("secondBrain.filterTopic", { name: topic.name })}</Chip>
            <Button size="sm" variant="ghost" onClick={() => onTopic(null)}>
              {t("secondBrain.clearTopic")}
            </Button>
          </div>
        )}
        {notes.isPending && <LoadingList count={4} />}
        {notes.isError && <ErrorState error={notes.error} onRetry={() => void notes.refetch()} />}
        {notes.isSuccess &&
          list.length === 0 &&
          (filtered ? (
            <EmptyState size="inline">{t("secondBrain.noMatch")}</EmptyState>
          ) : (
            <EmptyState size="panel" icon="constellation" title={t("secondBrain.empty.title")}>
              {t("secondBrain.empty.text")}
            </EmptyState>
          ))}
        {list.length > 0 && (
          <ul className="brain__list">
            {list.map((note) => (
              <li key={note.id}>
                <NoteRow note={note} onOpen={() => onOpen(note.id)} />
              </li>
            ))}
          </ul>
        )}
        {notes.hasNextPage && (
          <Button className="brain__more" loading={notes.isFetchingNextPage} onClick={() => void notes.fetchNextPage()}>
            {t("secondBrain.more")}
          </Button>
        )}
      </div>
      <TopicsColumn current={topic?.id ?? null} onTopic={onTopic} />
    </div>
  );
}

/** Names held by both a personal and a team topic: the team's one says so beside its name. */
function twinNames(topics: BrainTopic[]) {
  const seen = new Map<string, Set<string>>();
  for (const x of topics) {
    const key = x.name.toLowerCase();
    seen.set(key, (seen.get(key) ?? new Set()).add(x.scope));
  }
  return new Set([...seen].filter(([, scopes]) => scopes.size > 1).map(([name]) => name));
}

const topicIcon = (kind: BrainTopic["kind"]): IconName =>
  kind === "person" ? "person" : kind === "project" ? "flag" : "star";

function CaptureBox() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const capture = useCaptureNote(org.id);
  const [text, setText] = useState("");
  const [scope, setScope] = useState<BrainNoteScope>("personal");
  const keep = (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || capture.isPending) return;
    capture.mutate(
      { body, scope, via: "app" },
      {
        onSuccess: () => {
          setText("");
          toast.show(t(scope === "team" ? "secondBrain.capture.savedTeam" : "secondBrain.capture.saved"));
        },
        onError: (error) => toast.show(errorText(t, error), "error"),
      },
    );
  };
  return (
    <form className="brain__capture" onSubmit={keep} aria-label={t("secondBrain.capture.label")}>
      <Textarea
        aria-label={t("secondBrain.capture.label")}
        placeholder={t("secondBrain.capture.placeholder")}
        rows={2}
        autoGrow
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) keep();
        }}
      />
      <div className="brain__capture-bar">
        <Segmented
          size="sm"
          value={scope}
          onValueChange={setScope}
          label={t("secondBrain.scope.label")}
          options={[
            { value: "personal", label: t("secondBrain.scope.personal") },
            { value: "team", label: t("secondBrain.scope.team") },
          ]}
        />
        <Button type="submit" size="sm" variant="primary" disabled={!text.trim()} loading={capture.isPending}>
          {t("secondBrain.capture.keep")}
        </Button>
      </div>
      <p className="brain__tip">{t("secondBrain.capture.tip")}</p>
    </form>
  );
}

function BriefCard({ onOpen }: { onOpen: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const [period, setPeriod] = useState<BrainPeriod>("day");
  const brief = useBrainBrief(org.id, period, i18n.language);
  const rewrite = useRewriteBrainBrief(org.id);
  const lines = brief.data?.lines ?? [];
  const plainText = (line: (typeof lines)[number]) =>
    line.text ||
    (line.kind === "new"
      ? t("secondBrain.brief.newPlain", { count: line.notes.length })
      : t("secondBrain.brief.backPlain"));
  return (
    <section className="brain__brief" aria-labelledby="brain-brief">
      <header className="brain__brief-head">
        <h2 id="brain-brief" className="brain__brief-title">
          <Icon name="sparkle" size={16} />
          {t("secondBrain.brief.label")}
        </h2>
        <Segmented
          size="sm"
          value={period}
          onValueChange={setPeriod}
          label={t("secondBrain.brief.label")}
          options={[
            { value: "day", label: t("secondBrain.brief.day") },
            { value: "week", label: t("secondBrain.brief.week") },
          ]}
        />
        <Button
          size="sm"
          variant="ghost"
          icon="refresh"
          loading={rewrite.isPending}
          onClick={() =>
            rewrite.mutate(
              { period, language: i18n.language },
              { onError: (error) => toast.show(errorText(t, error), "error") },
            )
          }
        >
          {t("secondBrain.brief.rewrite")}
        </Button>
      </header>
      {brief.isPending && <LoadingList count={2} />}
      {brief.isSuccess && lines.length === 0 && <p className="brain__quiet">{t("secondBrain.brief.empty")}</p>}
      {lines.length > 0 && (
        <ul className="brain__brief-lines">
          {lines.map((line) => (
            <li
              key={`${line.kind}-${line.text}-${line.notes.map((n) => n.id).join()}`}
              className={`brain__brief-line brain__brief-line--${line.kind}`}
            >
              <span className="brain__brief-kind">{t(`secondBrain.brief.kinds.${line.kind}`)}</span>
              <span className="brain__brief-text">
                {plainText(line)}
                {line.notes.map((n) => (
                  <button key={n.id} type="button" className="brain__ref" onClick={() => onOpen(n.id)}>
                    {n.title}
                  </button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
      {brief.data?.via === "plain" && lines.length > 0 && (
        <p className="brain__quiet">{t("secondBrain.brief.plainHint")}</p>
      )}
    </section>
  );
}

function NoteRow({ note, onOpen }: { note: BrainNote; onOpen: () => void }) {
  const { t, i18n } = useTranslation();
  const host = noteHost(note);
  const line = noteLine(note);
  const shownLine = line && line !== note.title ? line : "";
  return (
    <button type="button" className="brain__row" onClick={onOpen}>
      <span className="brain__row-icon ac-iconline">
        <Icon name={KIND_ICON[note.kind]} size={16} />
      </span>
      <span className="brain__row-main">
        <span className="brain__row-title">
          {note.title || t(`secondBrain.noteKind.${note.kind}`)}
          {note.scope === "team" && <Chip className="brain__badge">{t("secondBrain.scope.teamBadge")}</Chip>}
        </span>
        {shownLine && <span className="brain__row-line">{shownLine}</span>}
        <span className="brain__row-meta">
          {host ? `${host} · ` : ""}
          {t(`secondBrain.via.${note.via}`)} · {relativeTime(t, i18n.language, note.createdAt)}
          {!note.organized && ` · ${t("secondBrain.organizing")}`}
        </span>
        {note.topics.length > 0 && (
          <span className="brain__row-topics">
            {note.topics.map((topic) => (
              <span key={topic.id} className="brain__tag">
                {topic.name}
              </span>
            ))}
          </span>
        )}
      </span>
    </button>
  );
}

function TopicsColumn({ current, onTopic }: { current: string | null; onTopic: (topic: BrainTopic | null) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const topics = useBrainTopics(org.id);
  const all = topics.data?.topics ?? [];
  const twins = twinNames(all);
  const groups = (["project", "person", "topic"] as const)
    .map((kind) => ({
      kind,
      items: all
        .filter((x) => x.kind === kind)
        .sort((a, b) => b.notes - a.notes)
        .slice(0, 12),
    }))
    .filter((g) => g.items.length > 0);
  return (
    <aside className="brain__topics" aria-label={t("secondBrain.topics.title")}>
      {topics.isSuccess && groups.length === 0 && <p className="brain__quiet">{t("secondBrain.topics.empty")}</p>}
      {groups.map((g) => (
        <section key={g.kind} className="brain__topic-group">
          <GroupHeading level={3} title={t(`secondBrain.kinds.${g.kind}`)} count={g.items.length} />
          <ul>
            {g.items.map((topic) => (
              <li key={topic.id}>
                <button
                  type="button"
                  className="brain__topic"
                  aria-pressed={current === topic.id}
                  onClick={() => onTopic(current === topic.id ? null : topic)}
                >
                  <Icon name={topicIcon(topic.kind)} size={16} />
                  <span className="brain__topic-name">
                    {topic.name}
                    {twins.has(topic.name.toLowerCase()) && topic.scope === "team" && (
                      <span className="brain__topic-scope"> · {t("secondBrain.scope.teamBadge")}</span>
                    )}
                  </span>
                  <span className="brain__topic-count">{topic.notes}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </aside>
  );
}

function AskTab({ onOpen }: { onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const ask = useAskBrain(org.id);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<BrainAnswer | null>(null);
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    const words = question.trim();
    if (!words || ask.isPending) return;
    ask.mutate(
      { question: words },
      { onSuccess: setAnswer, onError: (error) => toast.show(errorText(t, error), "error") },
    );
  };
  return (
    <div className="brain__ask">
      <form className="brain__ask-box" onSubmit={send}>
        <Field
          label={t("secondBrain.ask.label")}
          hint={{ name: t("secondBrain.ask.label"), text: t("secondBrain.ask.hint") }}
        >
          <Textarea
            rows={2}
            autoGrow
            placeholder={t("secondBrain.ask.placeholder")}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
        </Field>
        <div className="ac-acts">
          <Button type="submit" variant="primary" icon="sparkle" disabled={!question.trim()} loading={ask.isPending}>
            {t("secondBrain.ask.button")}
          </Button>
        </div>
      </form>
      {ask.isPending && <p className="brain__quiet brain__thinking">{t("secondBrain.ask.thinking")}</p>}
      {answer && !ask.isPending && <AnswerView answer={answer} onOpen={onOpen} />}
    </div>
  );
}

/** The answer's parts, each keyed by where it starts in the words. */
function keyedParts(answer: string) {
  let at = 0;
  return citedParts(answer).map((part) => {
    const key = `p${at}`;
    at += typeof part === "string" ? part.length : String(part).length + 2;
    return { part, key };
  });
}

function AnswerView({ answer, onOpen }: { answer: BrainAnswer; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const reason =
    answer.reason === "nothing"
      ? t("secondBrain.ask.none")
      : answer.reason === "no_ai"
        ? t("secondBrain.ask.noAi")
        : answer.reason === "busy"
          ? t("secondBrain.ask.busy")
          : null;
  return (
    <section className="brain__answer" aria-live="polite">
      {answer.answer && (
        <p className="brain__answer-text">
          {keyedParts(answer.answer).map(({ part, key }) => {
            if (typeof part === "string") return <span key={key}>{part}</span>;
            const source = answer.sources[part - 1];
            return source ? (
              <button
                key={key}
                type="button"
                className="brain__cite"
                aria-label={t("secondBrain.ask.cite", { n: part })}
                onClick={() => onOpen(source.id)}
              >
                {part}
              </button>
            ) : null;
          })}
        </p>
      )}
      {reason && <p className="brain__quiet">{reason}</p>}
      {answer.sources.length > 0 && (
        <>
          <GroupHeading level={3} title={t("secondBrain.ask.sources")} count={answer.sources.length} />
          <ol className="brain__sources">
            {answer.sources.map((note, i) => (
              <li key={note.id}>
                <span className="brain__source-n">{i + 1}</span>
                <NoteRow note={note} onOpen={() => onOpen(note.id)} />
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

const MAP_W = 960;
const MAP_H = 560;

function MapTab({ onTopic }: { onTopic: (topic: BrainTopic) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const graph = useBrainGraph(org.id);
  const sky = useMemo(() => (graph.data ? constellation(graph.data, MAP_W, MAP_H) : null), [graph.data]);
  const twins = useMemo(() => twinNames(graph.data?.topics ?? []), [graph.data]);
  const [hover, setHover] = useState<string | null>(null);
  const near = useMemo(() => (sky && hover ? neighbours(sky.links, hover) : new Set<string>()), [sky, hover]);
  if (graph.isPending) return <LoadingList count={3} />;
  if (graph.isError) return <ErrorState error={graph.error} onRetry={() => void graph.refetch()} />;
  if (!sky || sky.stars.length === 0)
    return (
      <EmptyState size="panel" icon="constellation" title={t("secondBrain.map.label")}>
        {t("secondBrain.map.empty")}
      </EmptyState>
    );
  const lit = (id: string) => !hover || hover === id || near.has(id);
  return (
    <section className="brain__map" aria-label={t("secondBrain.map.label")}>
      <div className="brain__sky-wrap">
        <svg viewBox={`0 0 ${MAP_W} ${MAP_H}`} className="brain__sky" aria-hidden="true">
          {sky.links.map((l) => (
            <line
              key={`${l.from.topic.id}-${l.to.topic.id}`}
              x1={l.from.x}
              y1={l.from.y}
              x2={l.to.x}
              y2={l.to.y}
              className="brain__sky-link"
              data-lit={!!hover && (l.from.topic.id === hover || l.to.topic.id === hover)}
              strokeWidth={0.6 + l.weight * 1.6}
            />
          ))}
          {sky.stars.map((s, i) => (
            <g
              key={s.topic.id}
              className={`brain__star brain__star--${s.topic.kind}`}
              data-lit={lit(s.topic.id)}
              style={{ animationDelay: `${(i % 9) * 0.4}s` }}
              transform={`translate(${s.x} ${s.y})`}
            >
              <circle r={s.r * 2.4} className="brain__star-glow" />
              <circle r={s.r} className="brain__star-core" />
              <text y={s.r + 14} textAnchor="middle" className="brain__star-name">
                {s.topic.name}
              </text>
            </g>
          ))}
        </svg>
        {sky.stars.map((s) => {
          const size = Math.max(s.r + 6, 14) * 2;
          return (
            <button
              key={s.topic.id}
              type="button"
              className="brain__star-btn"
              style={{
                left: `${(s.x / MAP_W) * 100}%`,
                top: `${(s.y / MAP_H) * 100}%`,
                width: size,
                height: size,
              }}
              aria-label={[
                s.topic.name,
                twins.has(s.topic.name.toLowerCase()) && s.topic.scope === "team"
                  ? t("secondBrain.scope.teamBadge")
                  : "",
                t(topicKindKey(s.topic.kind)),
                t("secondBrain.topics.notes", { count: s.topic.notes }),
              ]
                .filter(Boolean)
                .join(", ")}
              onClick={() => onTopic(s.topic)}
              onMouseEnter={() => setHover(s.topic.id)}
              onMouseLeave={() => setHover(null)}
              onFocus={() => setHover(s.topic.id)}
              onBlur={() => setHover(null)}
            />
          );
        })}
      </div>
      <p className="brain__quiet">{t("secondBrain.map.legend")}</p>
      <div className="brain__legend">
        {(["topic", "person", "project"] as const).map((kind) => (
          <span key={kind} className={`brain__legend-item brain__star--${kind}`}>
            <span className="brain__legend-dot" />
            {t(`secondBrain.kinds.${kind}`)}
          </span>
        ))}
      </div>
    </section>
  );
}

function ImportTab() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const imports = useBrainImports(org.id);
  const run = useImportNotes(org.id);
  const remove = useDeleteImport(org.id);
  const [source, setSource] = useState<BrainImportSource>("notion");
  const [scope, setScope] = useState<BrainNoteScope>("personal");
  const [files, setFiles] = useState<File[]>([]);
  const [removing, setRemoving] = useState<string | null>(null);
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const pick = (list: FileList | null) => setFiles(list ? [...list] : []);
  const start = () => {
    if (files.length === 0) return;
    const first = files[0];
    const folder = (first as File & { webkitRelativePath?: string }).webkitRelativePath?.split("/")[0];
    const named = files.map((f) => {
      const path = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
      return path ? new File([f], path, { type: f.type }) : f;
    });
    run.mutate(
      { source, scope, name: folder || first?.name || t(`secondBrain.import.source.${source}`), files: named },
      {
        onSuccess: (done) => {
          setFiles([]);
          toast.show(
            done.skipped > 0
              ? `${t("secondBrain.import.done", { count: done.notes })}. ${t("secondBrain.import.skipped", { count: done.skipped })}`
              : t("secondBrain.import.done", { count: done.notes }),
          );
        },
        onError: (error) => toast.show(errorText(t, error), "error"),
      },
    );
  };
  const past = imports.data?.imports ?? [];
  const removingRow = past.find((i) => i.id === removing) ?? null;
  return (
    <div className="brain__import">
      <p className="brain__lead">{t("secondBrain.import.lead")}</p>
      <fieldset className="brain__sources-pick">
        <legend className="ac-visually-hidden">{t("secondBrain.import.title")}</legend>
        {IMPORT_SOURCES.map((s) => (
          <label key={s} className="brain__source-card" data-on={source === s}>
            <input
              type="radio"
              name="brain-import-source"
              className="ac-visually-hidden"
              checked={source === s}
              onChange={() => setSource(s)}
            />
            <span className="brain__source-name">{t(`secondBrain.import.source.${s}`)}</span>
            <span className="brain__source-how">{t(`secondBrain.import.how.${s}`)}</span>
          </label>
        ))}
      </fieldset>
      <div className="brain__import-bar">
        <input
          ref={filesRef}
          type="file"
          multiple
          accept={IMPORT_ACCEPT}
          hidden
          onChange={(e) => pick(e.target.files)}
        />
        <input
          ref={folderRef}
          type="file"
          hidden
          {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
          onChange={(e) => pick(e.target.files)}
        />
        <Button icon="upload" onClick={() => filesRef.current?.click()}>
          {t("secondBrain.import.pickFiles")}
        </Button>
        <Button icon="drive" onClick={() => folderRef.current?.click()}>
          {t("secondBrain.import.pickFolder")}
        </Button>
        <Segmented
          value={scope}
          onValueChange={setScope}
          label={t("secondBrain.scope.label")}
          options={[
            { value: "personal", label: t("secondBrain.scope.personal") },
            { value: "team", label: t("secondBrain.scope.team") },
          ]}
        />
        <Button variant="primary" disabled={files.length === 0} loading={run.isPending} onClick={start}>
          {run.isPending ? t("secondBrain.import.importing") : t("secondBrain.import.start")}
        </Button>
      </div>
      {files.length > 0 && <p className="brain__quiet">{t("secondBrain.import.picked", { count: files.length })}</p>}
      <GroupHeading title={t("secondBrain.import.past")} count={past.length} />
      {imports.isSuccess && past.length === 0 && <p className="brain__quiet">{t("secondBrain.import.none")}</p>}
      {past.length > 0 && (
        <ul className="brain__imports">
          {past.map((row) => (
            <li key={row.id} className="brain__import-row">
              <Icon name="download" size={16} />
              <span className="brain__import-name">
                {row.name}
                <span className="brain__row-meta">
                  {t(`secondBrain.import.source.${row.source}`)} · {t("secondBrain.import.done", { count: row.notes })}{" "}
                  · {relativeTime(t, i18n.language, row.createdAt)}
                </span>
              </span>
              <Button size="sm" variant="ghost" icon="trash" onClick={() => setRemoving(row.id)}>
                {t("secondBrain.import.remove")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={removingRow !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t("secondBrain.import.removeTitle")}
        closeLabel={t("common.close")}
        width={440}
      >
        <DialogBody>
          <p>{t("secondBrain.import.removeText", { count: removingRow?.notes ?? 0 })}</p>
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setRemoving(null)}>{t("common.cancel")}</Button>
          <Button
            variant="danger"
            loading={remove.isPending}
            onClick={() =>
              removingRow &&
              remove.mutate(removingRow.id, {
                onSuccess: () => {
                  setRemoving(null);
                  toast.show(t("secondBrain.import.removed"));
                },
                onError: (error) => toast.show(errorText(t, error), "error"),
              })
            }
          >
            {t("secondBrain.import.remove")}
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

function NoteDialog({
  noteId,
  onClose,
  onTopic,
}: {
  noteId: string | null;
  onClose: () => void;
  onTopic: (topic: BrainTopic) => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const note = useBrainNote(org.id, noteId);
  const update = useUpdateNote(org.id);
  const remove = useDeleteNote(org.id);
  const [editing, setEditing] = useState<{ title: string; body: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const n = note.data;
  const close = () => {
    setEditing(null);
    setConfirming(false);
    onClose();
  };
  const fail = (error: unknown) => toast.show(errorText(t, error), "error");
  const move = (scope: BrainNoteScope) =>
    n &&
    update.mutate(
      { id: n.id, scope },
      {
        onSuccess: () => toast.show(t(scope === "team" ? "secondBrain.note.movedTeam" : "secondBrain.note.movedMine")),
        onError: fail,
      },
    );
  return (
    <Dialog
      open={noteId !== null}
      onOpenChange={(o) => !o && close()}
      title={
        confirming ? t("secondBrain.note.deleteTitle") : n?.title || (n ? t(`secondBrain.noteKind.${n.kind}`) : "")
      }
      closeLabel={t("secondBrain.note.close")}
      unsaved={editing !== null && !!n && (editing.title !== n.title || editing.body !== n.body)}
      width={confirming ? 440 : 600}
    >
      <DialogBody>
        {note.isPending && <LoadingList count={3} />}
        {note.isError && <ErrorState error={note.error} />}
        {n && confirming && <p>{t("secondBrain.note.deleteText")}</p>}
        {n && !confirming && editing && (
          <div className="brain__edit">
            <Field label={t("secondBrain.note.titleLabel")}>
              <input
                className="ac-input"
                value={editing.title}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
              />
            </Field>
            <Field label={t("secondBrain.note.bodyLabel")}>
              <Textarea
                rows={8}
                value={editing.body}
                onChange={(e) => setEditing({ ...editing, body: e.target.value })}
              />
            </Field>
          </div>
        )}
        {n && !confirming && !editing && (
          <div className="brain__read">
            <p className="brain__row-meta">
              {t(`secondBrain.via.${n.via}`)} ·{" "}
              {t("secondBrain.note.kept", { when: relativeTime(t, i18n.language, n.createdAt) })}
              {n.scope === "team" ? ` · ${t("secondBrain.scope.teamBadge")}` : ""}
            </p>
            {n.summary && <p className="brain__summary">{n.summary}</p>}
            {n.body && <p className="brain__body">{n.body}</p>}
            <div className="brain__read-links">
              {n.url && (
                <a className="ac-link" href={n.url} target="_blank" rel="noreferrer noopener">
                  {t("secondBrain.note.openLink")}
                </a>
              )}
              {n.source.messageId && n.source.channelId && (
                <Link
                  className="ac-link"
                  to={messagePath(org.id, { id: n.source.messageId, channelId: n.source.channelId })}
                  onClick={close}
                >
                  {t("secondBrain.note.openMessage")}
                </Link>
              )}
            </div>
            {n.topics.length > 0 ? (
              <div className="brain__read-topics">
                <span className="brain__row-meta">{t("secondBrain.note.about")}</span>
                {n.topics.map((topic) => (
                  <button
                    key={topic.id}
                    type="button"
                    className="brain__tag brain__tag--button"
                    onClick={() => {
                      close();
                      onTopic({ ...topic, scope: n.scope, notes: 0 });
                    }}
                  >
                    {topic.name}
                  </button>
                ))}
              </div>
            ) : (
              <p className="brain__quiet">{n.organized ? null : t("secondBrain.note.notOrganized")}</p>
            )}
          </div>
        )}
      </DialogBody>
      {n?.canEdit && (
        <DialogFooter>
          {confirming ? (
            <>
              <Button onClick={() => setConfirming(false)}>{t("secondBrain.note.cancel")}</Button>
              <Button
                variant="danger"
                loading={remove.isPending}
                onClick={() =>
                  remove.mutate(n.id, {
                    onSuccess: () => {
                      close();
                      toast.show(t("secondBrain.note.deleted"));
                    },
                    onError: fail,
                  })
                }
              >
                {t("secondBrain.note.delete")}
              </Button>
            </>
          ) : editing ? (
            <>
              <Button onClick={() => setEditing(null)}>{t("secondBrain.note.cancel")}</Button>
              <Button
                variant="primary"
                loading={update.isPending}
                disabled={!editing.title.trim() && !editing.body.trim()}
                onClick={() =>
                  update.mutate(
                    { id: n.id, title: editing.title.trim(), body: editing.body },
                    { onSuccess: () => setEditing(null), onError: fail },
                  )
                }
              >
                {t("secondBrain.note.save")}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" icon="trash" onClick={() => setConfirming(true)}>
                {t("secondBrain.note.delete")}
              </Button>
              {n.mine && (
                <Button
                  icon={n.scope === "team" ? "lock" : "members"}
                  loading={update.isPending}
                  onClick={() => move(n.scope === "team" ? "personal" : "team")}
                >
                  {t(n.scope === "team" ? "secondBrain.note.moveMine" : "secondBrain.note.moveTeam")}
                </Button>
              )}
              <Button variant="primary" icon="edit" onClick={() => setEditing({ title: n.title, body: n.body })}>
                {t("secondBrain.note.edit")}
              </Button>
            </>
          )}
        </DialogFooter>
      )}
    </Dialog>
  );
}
