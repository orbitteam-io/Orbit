import { Button, Dialog, DialogBody, DialogFooter } from "@cyryx-orbit/ui";
import { type CSSProperties, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CodeHomeSky } from "./CodeSky";

const SEEN_KEY = "code:betaSeen";
const ADDED = ["worktree", "anyAi", "beside"] as const;
const REMOVED = ["paste", "watch"] as const;

function seen() {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    // No storage to remember it in: never in the way twice in one visit, and not at all without it.
    return true;
  }
}

/**
 * The Code page's beta notice (ADR 0215), once per browser, the first time a person opens the page: the mode's name
 * rises in deep space inside a moon's orbit, then what is new and what is gone, each line with its mark. Every way out
 * goes on: there is nothing to refuse.
 */
export function CodeBetaDialog() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(() => !seen());
  const go = useRef<HTMLButtonElement>(null);
  if (!open) return null;
  const close = () => {
    try {
      localStorage.setItem(SEEN_KEY, "1");
    } catch {}
    setOpen(false);
  };
  const step = (n: number) => ({ "--step": n }) as CSSProperties;
  return (
    <Dialog
      open
      onOpenChange={(next) => !next && close()}
      title={t("codeSessions.beta.title")}
      closeLabel={t("common.close")}
      width={480}
      bare
      initialFocus={go}
      className="code-beta"
    >
      <div className="code-beta__hero">
        <div className="code-stage" aria-hidden="true">
          <CodeHomeSky />
        </div>
        <svg className="code-beta__ring" viewBox="0 0 320 120" aria-hidden="true" focusable="false">
          <ellipse cx="160" cy="60" rx="150" ry="40" />
          <circle className="code-beta__moon" r="5" cx="10" cy="60" />
        </svg>
        <span className="code-mid__t code-mid__t--brand code-mid__t--space code-beta__name">
          {t("codeSessions.home.mode")}
        </span>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          icon="close"
          className="code-beta__close"
          aria-label={t("common.close")}
          onClick={close}
        />
      </div>
      {/* The dialog's name is its hidden title; this is the same sentence, drawn. */}
      <div className="code-beta__lede">
        <p className="code-beta__title" style={step(0)} aria-hidden="true">
          {t("codeSessions.beta.title")}
        </p>
        <p className="code-beta__text" style={step(1)}>
          {t("codeSessions.beta.text")}
        </p>
      </div>
      <DialogBody>
        <ul className="code-beta__diff">
          {ADDED.map((key, n) => (
            <li key={key} data-kind="add" style={step(2 + n)}>
              <span className="code-beta__mark" aria-hidden="true" />
              {t(`codeSessions.beta.added.${key}`)}
            </li>
          ))}
          {REMOVED.map((key, n) => (
            <li key={key} data-kind="del" style={step(2 + ADDED.length + n)}>
              <span className="code-beta__mark" aria-hidden="true" />
              {t(`codeSessions.beta.removed.${key}`)}
            </li>
          ))}
        </ul>
      </DialogBody>
      <DialogFooter>
        <Button ref={go} variant="primary" kbd={["↵"]} onClick={close}>
          {t("codeSessions.beta.go")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
