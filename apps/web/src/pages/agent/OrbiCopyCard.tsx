import { useApi } from "@cyryx-orbit/client";
import { scrubSecrets } from "@cyryx-orbit/client/lib/import/shared";
import {
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  Icon,
  Input,
  Textarea,
} from "@cyryx-orbit/ui";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { CardHead, useAgentEdit } from "./context";
import { COPY_LIMITS, copyFieldError, copyLabels } from "./orbi-copy";
import "./orbi-copy.css";

export function OrbiCopyCard() {
  const { i18n } = useTranslation();
  const words = copyLabels(i18n.language);
  const [open, setOpen] = useState(false);
  return (
    <Card as="section" className="agp-card" aria-labelledby="orbi-copy-title">
      <CardHead id="orbi-copy-title" icon="copy" title={words.title} />
      <p className="small muted">{words.summary}</p>
      <Button size="sm" className="agp-self-start" icon="link" onClick={() => setOpen(true)}>
        {words.open}
      </Button>
      {open && <OrbiCopyDialog onClose={() => setOpen(false)} />}
    </Card>
  );
}

type LinkState = { published: boolean; expiresAt: string | null; url?: string; processEnabled?: boolean };
type Step = "loading" | "failed" | "edit" | "ready" | "confirm" | "revoked";

// This is a separate draft. Neither the one-time address nor the edited text goes into the shared cache.
function OrbiCopyDialog({ onClose }: { onClose: () => void }) {
  const { org } = useOrg();
  const { agent, saved } = useAgentEdit();
  const { orbiCopies } = useApi();
  const { t, i18n } = useTranslation();
  const words = copyLabels(i18n.language);
  const reviewId = useId();
  const pt = i18n.language.startsWith("pt");
  const [include, setInclude] = useState(false);
  const [extra, setExtra] = useState({ skill: "", example: "", routine: "" });
  const extraFields = [
    ["skill", pt ? "Passos da habilidade" : "Skill instructions", 4000],
    ["example", pt ? "Exemplo sintético" : "Synthetic example", 1000],
    ["routine", pt ? "Instruções da rotina" : "Routine instructions", 1000],
  ] as const;
  const [link, setLink] = useState<LinkState>({ published: false, expiresAt: null });
  const [step, setStep] = useState<Step>("loading");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<"publishError" | "revokeError" | null>(null);
  const [copied, setCopied] = useState<"ok" | "manual" | null>(null);
  const [reviewed, setReviewed] = useState(false);
  const [redacted, setRedacted] = useState(false);
  const [fields, setFields] = useState(() => ({
    name: scrubSecrets(saved.name).text,
    role: scrubSecrets(saved.role).text,
    instructions: "",
  }));

  useEffect(() => {
    if (step !== "loading") return;
    let current = true;
    orbiCopies.get(org.id, agent.id).then(
      (status) => {
        if (!current) return;
        setLink(status);
        setStep("edit");
      },
      () => current && setStep("failed"),
    );
    return () => {
      current = false;
    };
  }, [orbiCopies, org.id, agent.id, step]);

  const edit = (key: keyof typeof fields, value: string) => {
    setReviewed(false);
    setFields((previous) => ({ ...previous, [key]: value }));
  };
  const loadSaved = () => {
    const result = scrubSecrets(saved.instructions);
    setRedacted(result.redacted);
    edit("instructions", result.text);
  };
  const nameError = copyFieldError("name", fields.name, words);
  const roleError = copyFieldError("role", fields.role, words);
  const instructionsError = copyFieldError("instructions", fields.instructions, words);
  const sendProcess = !!link.processEnabled && include;
  const valid =
    (!sendProcess ||
      extraFields.every(
        ([field, , max]) =>
          !!extra[field].trim() && extra[field].length <= max && !copyFieldError("instructions", extra[field], words),
      )) &&
    !!fields.name.trim() &&
    !!fields.instructions.trim() &&
    !nameError &&
    !roleError &&
    !instructionsError;
  const publish = async () => {
    if (busy || step !== "edit" || !valid || !reviewed || failure) return;
    setBusy(true);
    try {
      const result = await orbiCopies.publish(org.id, agent.id, {
        name: fields.name.trim(),
        role: fields.role.trim(),
        instructions: fields.instructions.trim(),
        reviewed: true,
        ...(sendProcess ? { process: { version: 1, ...extra } } : {}),
      });
      setLink({ published: true, expiresAt: result.expiresAt, url: result.url });
      setStep("ready");
    } catch {
      setFailure("publishError");
    } finally {
      setBusy(false);
    }
  };
  const revoke = async () => {
    if (busy || step !== "confirm" || failure) return;
    setBusy(true);
    try {
      await orbiCopies.revoke(org.id, agent.id);
      setLink({ published: false, expiresAt: null });
      setStep("revoked");
    } catch {
      setFailure("revokeError");
    } finally {
      setBusy(false);
    }
  };
  const copy = async () => {
    if (!link.url) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied("ok");
    } catch {
      setCopied("manual");
    }
  };
  const retry = () => {
    setFailure(null);
    setReviewed(false);
    setCopied(null);
    setStep("loading");
  };
  const expiration =
    link.expiresAt &&
    new Date(link.expiresAt).toLocaleString(i18n.language, {
      dateStyle: "medium",
      timeStyle: "short",
    });
  const editing = step === "edit";
  const confirming = step === "confirm";
  const active = link.published && (editing || step === "ready");
  return (
    <Dialog
      open
      width={560}
      title={
        confirming ? words.confirm : step === "ready" ? words.ready : step === "revoked" ? words.revoked : words.title
      }
      closeLabel={t("common.close")}
      onOpenChange={(open) => !open && !busy && onClose()}
      unsaved={busy || (editing && !!fields.instructions) || (step === "ready" && copied !== "ok")}
    >
      <DialogBody>
        {step === "loading" && <p role="status">{words.loading}</p>}
        {step === "failed" && <p role="alert">{words.loadError}</p>}
        {confirming && <p>{words.consequences}</p>}
        {step === "revoked" && <p role="status">{words.consequences}</p>}
        {active && (
          <div className="orbi-copy__status">
            <div>
              <b className="ac-iconline">
                <Icon name="link" size={16} />
                {words.active}
              </b>
              {expiration && (
                <p className="small muted">
                  {words.expires} {expiration}
                </p>
              )}
            </div>
            <Button size="sm" disabled={busy || !!failure} onClick={() => setStep("confirm")}>
              {words.revoke}
            </Button>
          </div>
        )}
        {editing && (
          <>
            {active && <p className="small muted">{words.rotate}</p>}
            <div className="orbi-copy__notice ac-iconline">
              <Icon name="shield" size={18} />
              <div>
                <p>{words.privacy}</p>
                <p className="small muted">
                  {sendProcess
                    ? pt
                      ? "Apenas os textos abaixo são incluídos. Não use dados reais. A habilidade e o exemplo ficarão visíveis à equipe de destino."
                      : "Only the text below is included. Use fictional data. The destination team can read the skill and example."
                    : words.excluded}
                </p>
              </div>
            </div>
            <div className="orbi-copy__fields">
              <Field label={words.name} error={nameError}>
                <Input
                  value={fields.name}
                  required
                  disabled={busy}
                  autoComplete="off"
                  onChange={(e) => edit("name", e.target.value)}
                />
              </Field>
              <Field label={words.role} error={roleError}>
                <Input
                  value={fields.role}
                  disabled={busy}
                  autoComplete="off"
                  onChange={(e) => edit("role", e.target.value)}
                />
              </Field>
            </div>
            <Field
              label={words.instructions}
              error={instructionsError}
              example={redacted ? words.redacted : undefined}
              labelAside={
                <span className="small muted ac-num">
                  {fields.instructions.length} / {COPY_LIMITS.instructions}
                </span>
              }
            >
              <Textarea
                rows={5}
                value={fields.instructions}
                placeholder={words.placeholder}
                required
                disabled={busy}
                onChange={(e) => {
                  setRedacted(false);
                  edit("instructions", e.target.value);
                }}
              />
            </Field>
            {!fields.instructions && saved.instructions.trim() && (
              <Button variant="link" className="agp-self-start" disabled={busy} onClick={loadSaved}>
                {words.load}
              </Button>
            )}
            {link.processEnabled && (
              <>
                <label className="orbi-copy__check">
                  <input
                    type="checkbox"
                    checked={include}
                    disabled={busy}
                    onChange={(e) => {
                      setInclude(e.target.checked);
                      setReviewed(false);
                    }}
                  />
                  {pt ? "Incluir habilidade, exemplo e rotina pausada" : "Include skill, example and paused routine"}
                </label>
                {include && (
                  <>
                    {extraFields.map(([key, label, max]) => (
                      <Field key={key} label={label} error={copyFieldError("instructions", extra[key], words)}>
                        <Textarea
                          rows={3}
                          required
                          disabled={busy}
                          value={extra[key]}
                          maxLength={max}
                          onChange={(e) => {
                            setExtra({ ...extra, [key]: e.target.value });
                            setReviewed(false);
                          }}
                        />
                      </Field>
                    ))}
                    <small>
                      {pt
                        ? "A rotina será criada pausada, às sextas às 10h UTC."
                        : "The Friday 10:00 UTC routine starts paused."}
                    </small>
                  </>
                )}
              </>
            )}
            <div className="orbi-copy__check">
              <Checkbox
                id={reviewId}
                checked={reviewed}
                disabled={busy || !valid || !!failure}
                onCheckedChange={setReviewed}
              />
              <label htmlFor={reviewId}>
                {sendProcess
                  ? pt
                    ? "Revisei todos os campos e autorizo a publicação."
                    : "I reviewed all fields and authorize publication."
                  : words.reviewed}
              </label>
            </div>
          </>
        )}
        {step === "ready" && (
          <Field label={words.link} example={copied === "manual" ? words.manualCopy : words.saveNow}>
            <Input value={link.url} readOnly onFocus={(e) => e.currentTarget.select()} />
          </Field>
        )}
        {failure && (
          <p role="alert" className="newag__err">
            {words[failure]}
          </p>
        )}
      </DialogBody>
      <DialogFooter>
        {confirming && !failure ? (
          <Button disabled={busy} onClick={() => setStep(link.url ? "ready" : "edit")}>
            {words.keep}
          </Button>
        ) : (
          <Button disabled={busy} onClick={onClose}>
            {t(editing ? "common.cancel" : "common.close")}
          </Button>
        )}
        {failure || step === "failed" ? (
          <Button variant="primary" onClick={retry}>
            {words.retry}
          </Button>
        ) : confirming ? (
          <Button variant="danger" onClick={revoke} loading={busy}>
            {words.revoke}
          </Button>
        ) : editing ? (
          <Button variant="primary" icon="link" loading={busy} disabled={!reviewed || !valid} onClick={publish}>
            {active ? words.replace : words.publish}
          </Button>
        ) : step === "ready" ? (
          <Button variant="primary" icon={copied === "ok" ? "check" : "copy"} onClick={copy}>
            {copied === "ok" ? words.copied : words.copy}
          </Button>
        ) : null}
      </DialogFooter>
    </Dialog>
  );
}
