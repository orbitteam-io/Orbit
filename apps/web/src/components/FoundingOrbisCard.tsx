import { useChangeFounding, useFoundingOrbis, useMe } from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import {
  Button,
  Card,
  CardHeader,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  FoundingMark,
  SearchField,
  Segmented,
  Textarea,
} from "@cyryx-orbit/ui";
import { useDeferredValue, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import "./founding.css";

/** Addresses as people paste them: one a line, or split by commas, semicolons or spaces. */
const splitEmails = (text: string) =>
  text
    .split(/[\s,;]+/)
    .map((e) => e.trim())
    .filter(Boolean);

/**
 * Founding Orbis (ADR 0278), for the installation's owner alone (`me.user.grantsFounding`): how many there are, and
 * a dialog to mark or unmark them by address and to read the waiting list in invite order, Founding Orbis first.
 */
export function FoundingOrbisCard() {
  const { t } = useTranslation();
  const me = useMe().data;
  const owner = me?.user.grantsFounding === true;
  const [open, setOpen] = useState(false);
  const summary = useFoundingOrbis({ only: true, q: "" }, owner);
  if (!owner) return null;
  const first = summary.data?.pages[0];
  return (
    <Card aria-labelledby="sec-founding">
      <CardHeader
        id="sec-founding"
        icon="star"
        title={t("settings.founding.title")}
        subtitle={
          first
            ? t("common.joinSentences", {
                a: t("settings.founding.subtitle"),
                b: t("settings.founding.counts", { total: first.total, waiting: first.waiting }),
              })
            : t("settings.founding.subtitle")
        }
        action={
          <Button size="sm" onClick={() => setOpen(true)}>
            {t("settings.founding.manage")}
          </Button>
        }
      />
      <FoundingDialog open={open} onClose={() => setOpen(false)} />
    </Card>
  );
}

function FoundingDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [text, setText] = useState("");
  const [only, setOnly] = useState<"only" | "everyone">("only");
  const [q, setQ] = useState("");
  const search = useDeferredValue(q.trim().toLowerCase());
  const list = useFoundingOrbis({ only: only === "only", q: search }, open);
  const change = useChangeFounding();
  const [said, setSaid] = useState<string | null>(null);
  const { reset } = change;
  useEffect(() => {
    if (!open) return;
    setText("");
    setSaid(null);
    reset();
  }, [open, reset]);

  const emails = splitEmails(text);
  const run = (kind: "grant" | "revoke") =>
    change.mutate(
      { change: kind, emails },
      {
        onSuccess: (r) => {
          setText("");
          setSaid(
            [
              t("settings.founding.done", { count: r.changed }),
              r.invalid.length > 0 ? t("settings.founding.invalid", { count: r.invalid.length }) : null,
            ]
              .filter(Boolean)
              .join(". "),
          );
        },
      },
    );
  const entries = list.data?.pages.flatMap((p) => p.entries) ?? [];
  const date = (iso: string) => new Date(iso).toLocaleDateString(i18n.language, { day: "numeric", month: "short" });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t("settings.founding.title")}
      description={t("settings.founding.dialogText")}
      closeLabel={t("common.close")}
      width={560}
    >
      <DialogBody>
        <Field
          label={t("settings.founding.emails")}
          id="founding-emails"
          example={t("settings.founding.emailsExample")}
          error={change.isError ? errorText(t, change.error) : undefined}
        >
          <Textarea
            rows={3}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setSaid(null);
              reset();
            }}
          />
        </Field>
        <div className="founding__acts">
          <span className="ac-acts">
            <Button
              variant="primary"
              disabled={emails.length === 0}
              loading={change.isPending && change.variables?.change === "grant"}
              onClick={() => run("grant")}
            >
              {t("settings.founding.add")}
            </Button>
            <Button
              disabled={emails.length === 0}
              loading={change.isPending && change.variables?.change === "revoke"}
              onClick={() => run("revoke")}
            >
              {t("settings.founding.remove")}
            </Button>
          </span>
          <p className="small muted founding__said" aria-live="polite">
            {said}
          </p>
        </div>
        <div className="founding__tools">
          <SearchField
            size="sm"
            value={q}
            placeholder={t("settings.founding.search")}
            aria-label={t("settings.founding.search")}
            onChange={(e) => setQ(e.target.value)}
            onClear={() => setQ("")}
            clearLabel={t("filters.clearSearch")}
          />
          <Segmented
            size="sm"
            label={t("settings.founding.title")}
            value={only}
            onValueChange={setOnly}
            options={[
              { value: "only", label: t("settings.founding.only") },
              { value: "everyone", label: t("settings.founding.everyone") },
            ]}
          />
        </div>
        {list.isError ? (
          <p role="alert">{errorText(t, list.error)}</p>
        ) : list.data && entries.length === 0 ? (
          <p className="small muted">{t("settings.founding.empty")}</p>
        ) : (
          <ul className="ac-list founding__list" aria-busy={list.isLoading || undefined}>
            {entries.map((e) => (
              <li key={e.email} className="ac-list__row founding__row">
                <span className="list-col founding__who">
                  <span className="founding__email">{e.email}</span>
                  <span className="small muted">
                    {[
                      date(e.joinedAt),
                      e.invited ? t("settings.founding.invited") : t("settings.founding.waiting"),
                      e.hasAccount ? t("settings.founding.account") : null,
                      e.founding && e.grantedBy ? t("settings.founding.by", { name: e.grantedBy }) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {e.founding && <FoundingMark label={t("members.founding")} />}
              </li>
            ))}
          </ul>
        )}
        {list.hasNextPage && (
          <Button size="sm" variant="ghost" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            {t("settings.founding.more")}
          </Button>
        )}
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.close")}</Button>
      </DialogFooter>
    </Dialog>
  );
}
