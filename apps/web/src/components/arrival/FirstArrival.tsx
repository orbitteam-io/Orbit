import { firstName } from "@cyryx-orbit/client/lib/format";
import { rightHandOf, sceneTeam } from "@cyryx-orbit/client/lib/right-hand";
import { AgentSticker, Button, Dialog, DialogFooter, PixelSky, teamSky } from "@cyryx-orbit/ui";
import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { firstArrivalKey, firstArrivalPlan, welcomeSeen } from "@/lib/arrival";
import { lookOf } from "@/lib/look";
import { storage } from "@/lib/storage";

/** The page settles first (the welcome tour, a link's own dialog), then the crew decides whether to say hello. */
const SETTLE_MS = 1200;
/** At most this many of the crew line up (the one that leads in the middle, larger). */
const CREW = 5;

/**
 * A person's first visit to a workspace as an arrival on board (ADR 0280 addendum of 2026-12-07): once, for a member
 * who joined in the last days, the crew of Orbis lines up on the sky and waves, with a hello in words and one way on.
 * Never over another dialog, never twice (this browser keeps it, `firstArrivalKey`), and never after the welcome tour,
 * which opens with the crew already. With reduced motion the crew stands still, waving in one frame.
 */
export function FirstArrival() {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  const [open, setOpen] = useState(false);
  const go = useRef<HTMLButtonElement>(null);
  const key = firstArrivalKey(me.user.id, org.id);
  const joinedAt = dir.members.find((m) => m.userId === me.user.id)?.joinedAt;
  const ready = !dir.loading;
  useEffect(() => {
    if (!ready) return;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const decide = () => {
      const plan = firstArrivalPlan({
        seen: storage.get(key) !== null,
        joinedAt,
        welcomeShown: welcomeSeen(me.user.id, org.id),
        // A dialog, or the arrival's flight into the workspace still on screen: the crew waits for it.
        dialogOpen: document.querySelector("[role='dialog'], .entry-curtain") !== null,
      });
      if (plan === "settled") storage.set(key, "1");
      else if (plan === "greet") {
        storage.set(key, "1");
        setOpen(true);
      } else if (++tries < 20) timer = setTimeout(decide, SETTLE_MS * 2);
    };
    timer = setTimeout(decide, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [ready, key, joinedAt, me.user.id, org.id]);
  const lead = rightHandOf(dir.agents);
  const crew = useMemo(() => {
    const rest = dir.agents.filter((a) => a.id !== lead?.id).slice(0, CREW - 1);
    const all = lead ? [...rest.slice(0, 2), lead, ...rest.slice(2)] : rest;
    return all.length > 0 ? all : sceneTeam(dir.agents, lead);
  }, [dir.agents, lead]);
  const sky = useMemo(() => teamSky(1, 0.35), []);
  if (!open) return null;
  const first = firstName(me.user.name ?? "");
  const title = first ? t("firstArrival.title", { first }) : t("firstArrival.titleNoName");
  const close = () => setOpen(false);
  return (
    <Dialog
      open
      onOpenChange={(next) => !next && close()}
      title={title}
      closeLabel={t("common.close")}
      width={480}
      bare
      initialFocus={go}
      className="arrival first-arrival"
    >
      <div className="arrival-hero first-arrival__hero" aria-hidden="true">
        <div className="team-scene">
          <PixelSky options={sky} />
          <div className="first-arrival__crew">
            {crew.map((a, i) => (
              <span
                key={a.id}
                className="first-arrival__one"
                data-lead={a.id === lead?.id ? "" : undefined}
                style={{ "--i": i } as CSSProperties}
              >
                <AgentSticker
                  appearance={lookOf(a)}
                  mood="wave"
                  size={a.id === lead?.id ? 76 : 58}
                  seed={a.id}
                  label={a.name}
                />
              </span>
            ))}
          </div>
        </div>
      </div>
      {/* The dialog's name is its hidden title; this is the same line, drawn. */}
      <div className="arrival-lede">
        <p className="arrival-lede__title" aria-hidden="true">
          {title}
        </p>
        <p className="arrival-lede__text">
          {crew.length > 0 ? t("firstArrival.text", { org: org.name }) : t("firstArrival.textAlone", { org: org.name })}
        </p>
      </div>
      <DialogFooter>
        <Button ref={go} variant="primary" kbd={["↵"]} onClick={close}>
          {t("firstArrival.go")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
