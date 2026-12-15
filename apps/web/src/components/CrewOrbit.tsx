import type { Agent } from "@cyryx-orbit/client";
import { prefersReducedMotion, Starfield } from "@cyryx-orbit/ui";
import { Link } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";

/** The ellipse the crew rides, as shares of the band: its half width, half height and center below the band's foot. */
const RX = 0.42;
const RY = 0.78;
const CY = 1.18;
/** The part of the ellipse above the band's foot (degrees), where the crew rides; the rest is under the band. */
const FROM = 196;
const SPAN = 148;
/** Degrees a second, the same for all, so they keep their spacing and never pass through one another. */
const SPEED = 2.4;
/** Degrees at each end of the arc where one fades out and comes back in at the other end. */
const FADE = 12;
/** At most this many ride the band; the rest are on Crew. */
const RIDERS = 9;

/**
 * Overview's band (ADR 0108): the crew riding an orbit around a sun as one evenly spaced convoy, the ones at work
 * glowing and marked "in flight", each a link to its page. Decorative motion, held still under prefers-reduced-motion and while a pointer or the
 * keyboard is on the band.
 */
export function CrewOrbit({
  agents,
  busy,
  more = false,
  compact = false,
}: {
  agents: readonly Agent[];
  busy: ReadonlySet<string>;
  /** The new look (ADR 0311): how many more than ride the band, a link to Team, so a crew of 30 reads whole. */
  more?: boolean;
  /** Home's focused layout: a quiet status strip after the work that needs attention. */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const band = useRef<HTMLDivElement>(null);
  const riders = agents.slice(0, RIDERS);
  const key = riders.map((a) => `${a.id}:${busy.has(a.id) ? 1 : 0}`).join(",");

  useEffect(() => {
    const box = band.current;
    if (!box || !key) return;
    const els = [...box.querySelectorAll<HTMLElement>(".crew-orbit__rider")];
    // Evenly spread over the arc; they ride it left to right as one convoy, each fading out at the right end and back
    // in at the left, so the arc is never empty.
    const angles = els.map((_, i) => FROM + ((i + 0.5) * SPAN) / els.length);
    const place = () => {
      const w = box.clientWidth;
      const h = box.clientHeight;
      els.forEach((el, i) => {
        const at = angles[i] ?? FROM;
        const rad = (at * Math.PI) / 180;
        const edge = Math.min(at - FROM, FROM + SPAN - at);
        el.style.opacity = String(Math.max(0, Math.min(1, edge / FADE)));
        el.style.transform = `translate(${w / 2 + Math.cos(rad) * w * RX}px, ${h * CY + Math.sin(rad) * h * RY}px)`;
      });
    };
    place();
    if (prefersReducedMotion()) {
      const still = new ResizeObserver(place);
      still.observe(box);
      return () => still.disconnect();
    }
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      // Held while a pointer or the keyboard is on the band, so a face stays where it is to be clicked.
      const dt = box.matches(":hover, :focus-within") ? 0 : Math.min(0.1, (now - last) / 1000);
      last = now;
      for (let i = 0; i < angles.length; i++) {
        let at = (angles[i] ?? FROM) + dt * SPEED;
        if (at > FROM + SPAN) at -= SPAN;
        angles[i] = at;
      }
      place();
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [key]);

  if (riders.length === 0) return null;
  const flying = agents.filter((a) => busy.has(a.id)).length;
  return (
    <section className="crew-orbit" aria-label={t("home.orbit.title")} data-compact={compact || undefined}>
      <div className="crew-orbit__band" ref={band}>
        <Starfield stars={48} meteors seed={11} className="crew-orbit__stars" />
        <span className="crew-orbit__sun" aria-hidden="true" />
        <h2 className="crew-orbit__title">{t("home.orbit.title")}</h2>
        {flying > 0 && (
          <span className="crew-orbit__live">
            <i aria-hidden="true" />
            {t("home.orbit.live", { count: flying })}
          </span>
        )}
        {more && agents.length > riders.length && (
          <Link className="crew-orbit__more" to="/org/$orgId/team" params={{ orgId: org.id }}>
            {t("shellLook.crewMore", { count: agents.length - riders.length })}
          </Link>
        )}
        {riders.map((a) => (
          <Link
            key={a.id}
            className="crew-orbit__rider"
            data-busy={busy.has(a.id) || undefined}
            to="/org/$orgId/agents/$agentId"
            params={{ orgId: org.id, agentId: a.id }}
          >
            <AgentAvatar agentId={a.id} name={a.name} size="xl" />
            <span className="crew-orbit__tag">
              {a.name} · {t(busy.has(a.id) ? "home.orbit.flying" : "home.orbit.idle")}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}

/** Three numbers under the band, each with a ring that fills as it grows (full at `full`). */
export function HomeGauges({
  items,
  orgId,
  waitingOnly,
}: {
  orgId: string;
  waitingOnly: boolean;
  items: { key: string; label: string; count: number; full: number }[];
}) {
  return (
    <div className="home-gauges">
      {items.map((g) => {
        const share = g.count <= 0 ? 0 : Math.min(1, g.count / Math.max(1, g.full));
        return (
          <Link
            key={g.key}
            className="home-gauge"
            data-kind={g.key}
            data-active={g.count > 0 || undefined}
            to={g.key === "working" ? "/org/$orgId/task-manager" : "/org/$orgId/notifications"}
            params={{ orgId }}
            search={g.key === "waiting" && waitingOnly ? { filter: "waiting" as const } : {}}
          >
            <svg className="home-gauge__ring" viewBox="0 0 56 56" aria-hidden="true">
              <circle className="home-gauge__track" cx="28" cy="28" r="24" />
              <circle
                className="home-gauge__fill"
                cx="28"
                cy="28"
                r="24"
                pathLength={100}
                style={{ strokeDashoffset: 100 - share * 100 }}
              />
            </svg>
            <span className="home-gauge__text">
              <b>{g.count}</b>
              <span>{g.label}</span>
            </span>
          </Link>
        );
      })}
    </div>
  );
}
