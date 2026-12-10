import { HANDBOOK_QUESTIONS, type HandbookQuestion, looksLikeWebsite, useStartHandbook } from "@cyryx-orbit/client";
import { errorText } from "@cyryx-orbit/client/lib/errors";
import { assistantName, rightHandOf } from "@cyryx-orbit/client/lib/right-hand";
import { Button, Dialog, DialogBody, DialogFooter, Field, Input, Textarea } from "@cyryx-orbit/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import "./handbook-brain.css";

/*
 * "Build with Kepler" (ADR 0310, addendum of 2026-12-09): for someone who has never written a team handbook. One
 * question at a time, every one optional, then the website; Kepler takes the answers in the person's DM, reads the
 * site and the connected files and drafts the first pages in the Inbox. The dialog opens that DM once it starts.
 */

/** Steps: the five questions, then the website. */
const STEPS = HANDBOOK_QUESTIONS.length + 1;

/** The button that opens it, the kit's ask-an-agent button: on the empty Handbook and on its home. */
export function KeplerHandbookButton() {
  const { t } = useTranslation();
  const { org } = useOrg();
  const assistant = assistantName(useDirectory(org.id).agents);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="agent"
        icon="agent"
        onClick={() => setOpen(true)}
        title={t("secondBrain.kepler.ctaHint", { assistant })}
      >
        {t("secondBrain.kepler.cta", { assistant })}
      </Button>
      {open && <KeplerHandbookDialog onClose={() => setOpen(false)} />}
    </>
  );
}

export function KeplerHandbookDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const toast = useToast();
  const agents = useDirectory(org.id).agents;
  const kepler = rightHandOf(agents);
  const assistant = assistantName(agents);
  const start = useStartHandbook(org.id);
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<Partial<Record<HandbookQuestion, string>>>({});
  const [website, setWebsite] = useState("");
  const question = HANDBOOK_QUESTIONS[step];
  const last = step === STEPS - 1;
  const badSite = !looksLikeWebsite(website);
  const typed = Object.values(answers).some((a) => a?.trim()) || website.trim() !== "";

  const begin = () => {
    if (badSite) return;
    start.mutate(
      { answers, website: website.trim() || null },
      {
        onSuccess: (out) => {
          toast.show(t("secondBrain.kepler.started", { assistant }));
          onClose();
          void navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId: org.id, agentId: out.agentId } });
        },
        onError: (error) => toast.show(errorText(t, error), "error"),
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("secondBrain.kepler.title", { assistant })}
      description={t("secondBrain.kepler.intro", { assistant })}
      closeLabel={t("secondBrain.kepler.close")}
      unsaved={typed}
      width={560}
    >
      <DialogBody>
        <div className="kepler-hb">
          <div className="kepler-hb__head">
            {kepler && <AgentAvatar agent={kepler} name={kepler.name} size="lg" />}
            <div className="kepler-hb__progress">
              <span className="kepler-hb__step">{t("secondBrain.kepler.step", { n: step + 1, total: STEPS })}</span>
              <ol className="kepler-hb__dots" aria-hidden="true">
                {Array.from({ length: STEPS }, (_, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the steps are fixed
                  <li key={i} className={i < step ? "is-done" : i === step ? "is-now" : undefined} />
                ))}
              </ol>
            </div>
          </div>
          {question ? (
            <Field label={t(`secondBrain.kepler.q.${question}`)} example={t(`secondBrain.kepler.example.${question}`)}>
              <Textarea
                key={question}
                rows={4}
                autoGrow
                autoFocus
                maxLength={2000}
                value={answers[question] ?? ""}
                onChange={(e) => setAnswers({ ...answers, [question]: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) setStep(step + 1);
                }}
              />
            </Field>
          ) : (
            <>
              <Field
                label={t("secondBrain.kepler.website")}
                example={t("secondBrain.kepler.websiteExample")}
                error={badSite ? t("secondBrain.kepler.websiteBad") : undefined}
              >
                <Input
                  type="url"
                  inputMode="url"
                  autoFocus
                  maxLength={500}
                  placeholder={t("secondBrain.kepler.websiteExample")}
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") begin();
                  }}
                />
              </Field>
              <section className="kepler-hb__next" aria-labelledby="kepler-hb-next">
                <h3 id="kepler-hb-next">{t("secondBrain.kepler.next")}</h3>
                <p>{t("secondBrain.kepler.nextText", { assistant })}</p>
              </section>
            </>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        {step === 0 ? (
          <Button onClick={onClose}>{t("secondBrain.kepler.cancel")}</Button>
        ) : (
          <Button onClick={() => setStep(step - 1)}>{t("secondBrain.kepler.back")}</Button>
        )}
        {last ? (
          <Button variant="agent" icon="agent" loading={start.isPending} disabled={badSite} onClick={begin}>
            {t("secondBrain.kepler.start", { assistant })}
          </Button>
        ) : (
          <Button
            variant={question && answers[question]?.trim() ? "primary" : "default"}
            onClick={() => setStep(step + 1)}
          >
            {t(question && answers[question]?.trim() ? "secondBrain.kepler.continue" : "secondBrain.kepler.skip")}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}
