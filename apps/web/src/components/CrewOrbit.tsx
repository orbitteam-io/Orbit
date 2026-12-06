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
/** Degrees a second: one at work goes faster than one standing by. */
const FAST = 7;
const SLOW = 2.5;
/** At most this many ride the band; the rest are on Crew. */
const RIDERS = 9;

/**
 * Overview's band (ADR 0108): the crew riding an orbit around a sun, the ones at work faster and marked "in flight",
 * each a link to its page. Decorative motion, held still under prefers-reduced-motion and while a pointer or the
 * keyboard is on the band.
 */
export function CrewOrbit({ agents, busy }: { agents: readonly Agent[]; busy: ReadonlySet<string> }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const band = useRef<HTMLDivElement>(null);
  const riders = agents.slice(0, RIDERS);
  const key = riders.map((a) => `${a.id}:${busy.has(a.id) ? 1 : 0}`).join(",");

  useEffect(() => {
    const box = band.current;
    if (!box || !key) return;
    const els = [...box.querySelectorAll<HTMLElement>(".crew-orbit__rider")];
    // Spread over the upper arc, from left to right.
    const angles = els.map((_, i) => 200 + ((i + 0.5) * 140) / els.length);
    const place = () => {
      const w = box.clientWidth;
      const h = box.clientHeight;
      els.forEach((el, i) => {
        const rad = ((angles[i] ?? 0) * Math.PI) / 180;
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
      els.forEach((el, i) => {
        angles[i] = (angles[i] ?? 0) + dt * (el.dataset.busy ? FAST : SLOW);
      });
      place();
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [key]);

  if (riders.length === 0) return null;
  const flying = agents.filter((a) => busy.has(a.id)).length;
  return (
    <section className="crew-orbit" aria-label={t("home.orbit.title")}>
      <div className="crew-orbit__band" ref={band}>
        <Starfield stars={48} meteors seed={11} className="crew-orbit__stars" />
        <span className="crew-orbit__ring" aria-hidden="true" />
        <span className="crew-orbit__sun" aria-hidden="true" />
        <h2 className="crew-orbit__title">{t("home.orbit.title")}</h2>
        {flying > 0 && (
          <span className="crew-orbit__live">
            <i aria-hidden="true" />
            {t("home.orbit.live", { count: flying })}
          </span>
        )}
        {riders.map((a) => (
          <Link
            key={a.id}
            className="crew-orbit__rider"
            data-busy={busy.has(a.id) || undefined}
            to="/org/$orgId/agents/$agentId"
            params={{ orgId: org.id, agentId: a.id }}
          >
            <AgentAvatar agentId={a.id} name={a.name} size="lg" />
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
export function HomeGauges({ items }: { items: { key: string; label: string; count: number; full: number }[] }) {
  return (
    <div className="home-gauges">
      {items.map((g) => {
        const share = g.count <= 0 ? 0 : Math.min(1, g.count / Math.max(1, g.full));
        return (
          <div key={g.key} className="home-gauge" data-kind={g.key}>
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
          </div>
        );
      })}
    </div>
  );
}
