import { type Dashboard, type ReportState, useApi, useAskWidgetChange, type Widget } from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import { Button, Dialog, DialogBody, DialogFooter, Field, Input, Textarea } from "@cyryx-orbit/ui";
import { reportMarkup } from "@cyryx-orbit/ui/widgets/spec";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useOpenParam } from "@/lib/open-param";
import { useToast } from "@/lib/toast";

type Discussion = { state: ReportState | undefined; reload: () => void; board: Dashboard };

export function Publication({ state, reload, board }: Discussion) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const api = useApi().dashboards;
  const [preview, setPreview] = useState<{ html: string; digest: string } | null>(null);
  const [password, setPassword] = useState("");
  const [days, setDays] = useState("7");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [approved, setApproved] = useState(false);
  if (!state?.canPublish || !board.canManage) return null;
  const reset = () => {
    setPassword("");
    setApproved(false);
    setPreview(null);
    setUrl("");
    setProblem("");
    setConfirmRevoke(false);
  };
  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setProblem("");
    setBusy(true);
    try {
      await action();
    } catch (e) {
      setProblem(errorText(t, e, i18n.language));
    } finally {
      setBusy(false);
    }
  };
  const publish = () =>
    run(async () => {
      if (!preview || !approved) return;
      const result = await api.publishReport(org.id, board.id, {
        digest: preview.digest,
        days: Number(days),
        password,
      });
      setPassword("");
      setPreview(null);
      setUrl(result.url);
      reload();
    });
  const valid =
    password.trim().length >= 12 &&
    Number.isInteger(Number(days)) &&
    Number(days) >= 1 &&
    Number(days) <= 30 &&
    approved;
  return (
    <>
      <Button
        size="sm"
        disabled={busy}
        onClick={() =>
          run(async () => {
            reset();
            setPreview(await api.previewReport(org.id, board.id));
          })
        }
      >
        {t("dashboards.publishLink")}
      </Button>
      {state.expiresAt && (
        <>
          <small>{t("dashboards.validUntil", { date: new Date(state.expiresAt).toLocaleString(i18n.language) })}</small>
          <Button size="sm" onClick={() => setConfirmRevoke(true)}>
            {t("dashboards.revokeLink")}
          </Button>
        </>
      )}
      {problem && !preview && !confirmRevoke && <span role="alert">{problem}</span>}
      <Dialog
        open={!!preview || !!url || confirmRevoke}
        title={t(confirmRevoke ? "dashboards.revokeLink" : "dashboards.publishLink")}
        onOpenChange={(o) => {
          if (!o && !busy) reset();
        }}
        width={740}
        closeLabel={t("common.close")}
      >
        <DialogBody className="report-publish">
          {confirmRevoke ? (
            <p>{t("dashboards.revokeHint")}</p>
          ) : url ? (
            <>
              <p>{t("dashboards.saveLink")}</p>
              <Input
                aria-label={t("dashboards.publishLink")}
                readOnly
                value={url}
                onFocus={(e) => e.currentTarget.select()}
              />
            </>
          ) : (
            preview && (
              <>
                <p>{t("dashboards.snapshotHint")}</p>
                <iframe title={t("dashboards.report")} sandbox="" referrerPolicy="no-referrer" srcDoc={preview.html} />
                <Field label={t("dashboards.password")}>
                  <Input
                    autoComplete="new-password"
                    type="password"
                    value={password}
                    maxLength={128}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </Field>
                <Field label={t("dashboards.days")}>
                  <Input type="number" min={1} max={30} value={days} onChange={(e) => setDays(e.target.value)} />
                </Field>
                <label>
                  <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} />{" "}
                  {t("dashboards.approveSnapshot")}
                </label>
              </>
            )
          )}
          {problem && <span role="alert">{problem}</span>}
        </DialogBody>
        <DialogFooter>
          <Button disabled={busy} onClick={reset}>
            {t("common.close")}
          </Button>
          {preview && (
            <Button variant="primary" loading={busy} disabled={!valid || busy} onClick={publish}>
              {t("dashboards.publishLink")}
            </Button>
          )}
          {confirmRevoke && (
            <Button
              variant="danger"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  await api.revokeReport(org.id, board.id);
                  reset();
                  reload();
                })
              }
            >
              {t("dashboards.revokeLink")}
            </Button>
          )}
        </DialogFooter>
      </Dialog>
    </>
  );
}

export function SectionActions({ state, board, reload, widget }: Discussion & { widget: Widget }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const api = useApi().dashboards;
  const toast = useToast();
  const [section, setSection] = useOpenParam("section");
  const [excerpt, setExcerpt] = useState("");
  const [body, setBody] = useState("");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const ask = useAskWidgetChange(org.id);
  const spec = widget.spec;
  const page = spec?.kind === "text" ? spec.page : undefined;
  const notes = state?.comments.filter((n) => n.widgetId === widget.id) ?? [];
  const say = (e: unknown) => toast.show(errorText(t, e, i18n.language), "error");
  const run = async (job: () => Promise<void>) => {
    setBusy(true);
    try {
      await job();
      reload();
    } catch (e) {
      say(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {page && (
        <div className="report-page">
          <iframe
            sandbox=""
            title={widget.title}
            referrerPolicy="no-referrer"
            srcDoc={`<!doctype html><meta charset="utf-8"><style>:root{font:16px/1.5 system-ui;color-scheme:light dark}body{margin:16px;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%}th,td{padding:6px;text-align:start;border-bottom:1px solid #8886}pre{overflow:auto}</style>${reportMarkup(page)}`}
          />
          {board.canEdit &&
            page.choices?.map((choice) => (
              <Button size="sm" key={choice} onClick={() => setDraft(choice)}>
                {choice}
              </Button>
            ))}
          {draft && board.canEdit && (
            <div className="report-form">
              <Textarea
                aria-label={t("dashboards.changeRequest")}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                maxLength={500}
              />
              <Button size="sm" onClick={() => setDraft("")}>
                {t("common.cancel")}
              </Button>
              <Button
                size="sm"
                variant="primary"
                disabled={ask.isPending || !draft.trim()}
                onClick={() =>
                  ask.mutate(
                    { widgetId: widget.id, text: draft.trim() },
                    {
                      onSuccess: () => {
                        setDraft("");
                        toast.show(t("dashboards.requestSent"));
                      },
                      onError: say,
                    },
                  )
                }
              >
                {t("dashboards.changeRequest")}
              </Button>
            </div>
          )}
        </div>
      )}
      <div className="report-tools">
        {!section && (
          <Button size="sm" variant="ghost" onClick={() => setSection(widget.id)}>
            {t("dashboards.openPage")}
          </Button>
        )}
        {state && (
          <details className="report-comments">
            <summary>
              {t("dashboards.comments")} ({notes.length})
            </summary>
            {notes.map((n) => (
              <div key={n.id} className="report-note">
                <strong>{n.author}</strong> ·{" "}
                <time dateTime={n.createdAt}>{new Date(n.createdAt).toLocaleString(i18n.language)}</time>
                {n.excerpt && <blockquote>{n.excerpt}</blockquote>}
                <p>{n.body}</p>
                {(n.mine || board.canManage) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => run(() => api.removeComment(org.id, board.id, n.id))}
                  >
                    {t("dashboards.removeNote")}
                  </Button>
                )}
              </div>
            ))}
            {state.canComment && (
              <form
                className="report-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!body.trim() || busy) return;
                  void run(async () => {
                    await api.comment(org.id, board.id, {
                      widgetId: widget.id,
                      excerpt: excerpt.trim(),
                      body: body.trim(),
                    });
                    setBody("");
                    setExcerpt("");
                  });
                }}
              >
                <Input
                  aria-label={t("dashboards.excerpt")}
                  placeholder={t("dashboards.excerpt")}
                  value={excerpt}
                  maxLength={240}
                  onChange={(e) => setExcerpt(e.target.value)}
                />
                <Textarea
                  aria-label={t("dashboards.writeComment")}
                  placeholder={t("dashboards.writeComment")}
                  value={body}
                  maxLength={2000}
                  onChange={(e) => setBody(e.target.value)}
                />
                <Button type="submit" size="sm" disabled={busy || !body.trim()}>
                  {t("dashboards.addComment")}
                </Button>
              </form>
            )}
          </details>
        )}
      </div>
    </>
  );
}
