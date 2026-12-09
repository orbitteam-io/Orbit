import {
  type BrainAnswer,
  type BrainNote,
  type BrainNoteScope,
  type BrainPeriod,
  type BrainTopic,
  citedParts,
  noteHost,
  noteLine,
  useAskBrain,
  useBrainBrief,
  useBrainNote,
  useBrainNotes,
  useBrainTopics,
  useCaptureNote,
  useDeleteNote,
  useMakePage,
  useRewriteBrainBrief,
  useUpdateNote,
} from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import { relativeTime } from "@cyryx-orbit/client/lib/format";
import { messagePath } from "@cyryx-orbit/client/lib/message-links";
import { can } from "@cyryx-orbit/client/lib/permissions";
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
  Textarea,
} from "@cyryx-orbit/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import "./handbook-brain.css";

/*
 * The Handbook as the team's second brain (ADR 0310, addendum of 2026-12-09): keep anything in a line (for yourself, or
 * for the team, where it becomes a page in the Inbox folder the agents read), the brief of what changed, Ask (an answer
 * from the Handbook's pages and your notes, with its sources) and your own notes, which stay yours until you make one
 * a page.
 */

const KIND_ICON: Record<BrainNote["kind"], IconName> = {
  note: "note",
  link: "link",
  message: "message",
  file: "file",
  voice: "mic",
  email: "mail",
  import: "download",
};

const topicIcon = (kind: BrainTopic["kind"]): IconName =>
  kind === "person" ? "person" : kind === "project" ? "flag" : "star";

/** Keep a line: only for me (a note), or for the team (a Handbook page in the Inbox). */
export function HandbookCapture() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const capture = useCaptureNote(org.id);
  const writes = can(org, "edit_wiki");
  const [text, setText] = useState("");
  const [scope, setScope] = useState<BrainNoteScope>("personal");
  const keep = (e?: FormEvent) => {
    e?.preventDefault();
    const body = text.trim();
    if (!body || capture.isPending) return;
    capture.mutate(
      { body, scope: writes ? scope : "personal", via: "app" },
      {
        onSuccess: () => {
          setText("");
          toast.show(t(scope === "team" && writes ? "secondBrain.capture.savedTeam" : "secondBrain.capture.saved"));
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
        {writes ? (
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
        ) : (
          <span className="brain__quiet">{t("secondBrain.capture.onlyMine")}</span>
        )}
        <Button type="submit" size="sm" variant="primary" disabled={!text.trim()} loading={capture.isPending}>
          {t("secondBrain.capture.keep")}
        </Button>
      </div>
      <p className="brain__tip">
        {t(scope === "team" && writes ? "secondBrain.capture.tipTeam" : "secondBrain.capture.tip")}
      </p>
    </form>
  );
}

/** The day's or the week's brief: what I kept, what changed in the Handbook, an older note back, what to do next. */
export function HandbookBrief({ onOpenNote }: { onOpenNote: (id: string) => void }) {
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
      ? line.notes.length
        ? t("secondBrain.brief.newPlain", { count: line.notes.length })
        : t("secondBrain.brief.pagesPlain", { count: line.pages.length })
      : t("secondBrain.brief.backPlain"));
  return (
    <section className="brain__brief" aria-labelledby="brain__brief">
      <header className="brain__brief-head">
        <h2 id="brain__brief" className="brain__brief-title">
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
              key={`${line.kind}-${line.text}-${line.notes.map((n) => n.id).join()}-${line.pages.map((p) => p.slug).join()}`}
              className={`brain__brief-line brain__brief-line--${line.kind}`}
            >
              <span className="brain__brief-kind">{t(`secondBrain.brief.kinds.${line.kind}`)}</span>
              <span className="brain__brief-text">
                {plainText(line)}
                {line.pages.map((p) => (
                  <Link
                    key={p.slug}
                    className="brain__ref brain__ref--page"
                    to="/org/$orgId/wiki/$slug"
                    params={{ orgId: org.id, slug: p.slug }}
                  >
                    <Icon name="book" size={14} />
                    {p.title}
                  </Link>
                ))}
                {line.notes.map((n) => (
                  <button key={n.id} type="button" className="brain__ref" onClick={() => onOpenNote(n.id)}>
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

export function NoteRow({ note, onOpen }: { note: BrainNote; onOpen: () => void }) {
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

/** "My notes": what I kept only for me, by topic, person and project. No agent reads them. */
export function MyNotesView({ onOpenNote }: { onOpenNote: (id: string) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const [q, setQ] = useState("");
  const [topic, setTopic] = useState<BrainTopic | null>(null);
  const words = useDeferredValue(q.trim());
  const notes = useBrainNotes(org.id, { q: words || undefined, scope: "personal", topicId: topic?.id });
  const topics = useBrainTopics(org.id);
  const list = notes.data?.pages.flatMap((p) => p.notes) ?? [];
  const filtered = !!words || !!topic;
  const groups = (["project", "person", "topic"] as const)
    .map((kind) => ({
      kind,
      items: (topics.data?.topics ?? [])
        .filter((x) => x.kind === kind && x.scope === "personal")
        .sort((a, b) => b.notes - a.notes)
        .slice(0, 12),
    }))
    .filter((g) => g.items.length > 0);
  return (
    <div className="brain__view">
      <PageHeader title={t("secondBrain.notes.title")} meta={t("secondBrain.notes.subtitle")} />
      <div className="brain__notes">
        <div className="brain__main">
          <HandbookCapture />
          <SearchField
            aria-label={t("secondBrain.search")}
            placeholder={t("secondBrain.search")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onClear={() => setQ("")}
            clearLabel={t("filters.clearSearch")}
          />
          {topic && (
            <div className="brain__filter">
              <Chip icon={topicIcon(topic.kind)}>{t("secondBrain.filterTopic", { name: topic.name })}</Chip>
              <Button size="sm" variant="ghost" onClick={() => setTopic(null)}>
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
              <EmptyState size="panel" icon="note" title={t("secondBrain.empty.title")}>
                {t("secondBrain.empty.text")}
              </EmptyState>
            ))}
          {list.length > 0 && (
            <ul className="brain__list">
              {list.map((note) => (
                <li key={note.id}>
                  <NoteRow note={note} onOpen={() => onOpenNote(note.id)} />
                </li>
              ))}
            </ul>
          )}
          {notes.hasNextPage && (
            <Button
              className="brain__more"
              loading={notes.isFetchingNextPage}
              onClick={() => void notes.fetchNextPage()}
            >
              {t("secondBrain.more")}
            </Button>
          )}
        </div>
        <aside className="brain__topics" aria-label={t("secondBrain.topics.title")}>
          {topics.isSuccess && groups.length === 0 && <p className="brain__quiet">{t("secondBrain.topics.empty")}</p>}
          {groups.map((g) => (
            <section key={g.kind} className="brain__topic-group">
              <GroupHeading level={3} title={t(`secondBrain.kinds.${g.kind}`)} count={g.items.length} />
              <ul>
                {g.items.map((x) => (
                  <li key={x.id}>
                    <button
                      type="button"
                      className="brain__topic"
                      aria-pressed={topic?.id === x.id}
                      onClick={() => setTopic(topic?.id === x.id ? null : x)}
                    >
                      <Icon name={topicIcon(x.kind)} size={16} />
                      <span className="brain__topic-name">{x.name}</span>
                      <span className="brain__topic-count">{x.notes}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </aside>
      </div>
    </div>
  );
}

/** "Ask the Handbook": an answer from the pages this person sees and their own notes, with its sources. */
export function HandbookAskView({ onOpenNote }: { onOpenNote: (id: string) => void }) {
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
    <div className="brain__view">
      <PageHeader title={t("secondBrain.ask.label")} meta={t("secondBrain.ask.hint")} />
      <form className="brain__ask" onSubmit={send}>
        <Field label={t("secondBrain.ask.question")}>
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
      {answer && !ask.isPending && <AnswerView answer={answer} onOpenNote={onOpenNote} />}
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

function AnswerView({ answer, onOpenNote }: { answer: BrainAnswer; onOpenNote: (id: string) => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const pages = answer.pages ?? [];
  const reason =
    answer.reason === "nothing"
      ? t("secondBrain.ask.none")
      : answer.reason === "no_ai"
        ? t("secondBrain.ask.noAi")
        : answer.reason === "busy"
          ? t("secondBrain.ask.busy")
          : null;
  // Pages are numbered first, then the notes after them.
  const open = (n: number) => {
    const page = pages[n - 1];
    if (page) {
      void navigate({ to: "/org/$orgId/wiki/$slug", params: { orgId: org.id, slug: page.slug } });
      return;
    }
    const note = answer.sources[n - 1 - pages.length];
    if (note) onOpenNote(note.id);
  };
  return (
    <section className="brain__answer" aria-live="polite">
      {answer.answer && (
        <p className="brain__answer-text">
          {keyedParts(answer.answer).map(({ part, key }) => {
            if (typeof part === "string") return <span key={key}>{part}</span>;
            if (part < 1 || part > pages.length + answer.sources.length) return null;
            return (
              <button
                key={key}
                type="button"
                className="brain__cite"
                aria-label={t("secondBrain.ask.cite", { n: part })}
                onClick={() => open(part)}
              >
                {part}
              </button>
            );
          })}
        </p>
      )}
      {reason && <p className="brain__quiet">{reason}</p>}
      {pages.length > 0 && (
        <>
          <GroupHeading level={3} title={t("secondBrain.ask.pages")} count={pages.length} />
          <ol className="brain__sources">
            {pages.map((page, i) => (
              <li key={page.slug}>
                <span className="brain__source-n">{i + 1}</span>
                <Link className="brain__row" to="/org/$orgId/wiki/$slug" params={{ orgId: org.id, slug: page.slug }}>
                  <span className="brain__row-icon ac-iconline">
                    <Icon name="book" size={16} />
                  </span>
                  <span className="brain__row-main">
                    <span className="brain__row-title">{page.title}</span>
                    {page.excerpt && <span className="brain__row-line">{page.excerpt}</span>}
                    <span className="brain__row-meta">
                      {page.folder || t("wiki.root")} · {relativeTime(t, i18n.language, page.updatedAt)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </>
      )}
      {answer.sources.length > 0 && (
        <>
          <GroupHeading level={3} title={t("secondBrain.ask.sources")} count={answer.sources.length} />
          <ol className="brain__sources" start={pages.length + 1}>
            {answer.sources.map((note, i) => (
              <li key={note.id}>
                <span className="brain__source-n">{pages.length + i + 1}</span>
                <NoteRow note={note} onOpen={() => onOpenNote(note.id)} />
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}

/** One note: read it, edit it, make it a Handbook page, or delete it. */
export function NoteDialog({ noteId, onClose }: { noteId: string | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const navigate = useNavigate();
  const note = useBrainNote(org.id, noteId);
  const update = useUpdateNote(org.id);
  const remove = useDeleteNote(org.id);
  const makePage = useMakePage(org.id);
  const [editing, setEditing] = useState<{ title: string; body: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const n = note.data;
  const close = () => {
    setEditing(null);
    setConfirming(false);
    onClose();
  };
  const fail = (error: unknown) => toast.show(errorText(t, error), "error");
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
                  <span key={topic.id} className="brain__tag">
                    {topic.name}
                  </span>
                ))}
              </div>
            ) : (
              !n.organized && <p className="brain__quiet">{t("secondBrain.note.notOrganized")}</p>
            )}
            {n.mine && n.scope === "personal" && <p className="brain__quiet">{t("secondBrain.note.privateHint")}</p>}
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
              {n.mine && can(org, "edit_wiki") && (
                <Button
                  icon="book"
                  loading={makePage.isPending}
                  onClick={() =>
                    makePage.mutate(
                      { noteId: n.id },
                      {
                        onSuccess: (page) => {
                          close();
                          toast.show(t("secondBrain.note.madePage", { title: page.title }));
                          void navigate({ to: "/org/$orgId/wiki/$slug", params: { orgId: org.id, slug: page.slug } });
                        },
                        onError: fail,
                      },
                    )
                  }
                >
                  {t("secondBrain.note.makePage")}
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
