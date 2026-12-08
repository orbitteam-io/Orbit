import type { Machine } from "@cyryx-orbit/client";
import { useRetryCliFetch } from "@cyryx-orbit/client";
import { CLI_PROGRAMS } from "@cyryx-orbit/client/lib/activity";
import { cliFetchLine, shownFetch } from "@cyryx-orbit/client/lib/cli-fetch";
import {
  Button,
  Icon,
  Meter,
  ProviderLogo,
  prefersReducedMotion,
  SettingNote,
  Spinner,
  Starfield,
} from "@cyryx-orbit/ui";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "../AgentAvatar";
import { useOrg } from "../org-context";
import "./cli-fetch.css";

/**
 * A coding CLI its computer fetches by itself (ADR 0228 §6), in the agent's brain settings and its account in Contas
 * de IA: "Preparando o Claude Code no MacBook… 45%" with the kit's meter while it comes, and why it failed with "Tentar
 * de novo", which asks the computer to fetch it again now. Nothing once it is ready.
 */
export function CliFetchLine({
  machine,
  cli,
  agent,
  computer,
}: {
  machine: Machine;
  cli: string | undefined;
  /** How the line names the computer, inside a sentence; its own name when none (`computerName`'s for the Cloud's). */
  computer?: string;
  /** The agent the program comes for: its face carries it across (none: the maker's mark rides alone). */
  agent?: { id: string; name: string } | null;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const retry = useRetryCliFetch(org.id);
  const shown = cli ? shownFetch(machine, cli) : undefined;
  const line = shown ? cliFetchLine(t, machine.cliFetch?.[shown], shown, computer ?? machine.name) : null;
  if (!shown || !line) return null;
  if (!line.failed) {
    return (
      <div className="cli-fetch" role="status">
        <CliTrip percent={line.percent} cli={shown} computer={machine.os} agent={agent ?? null} />
        <p className="ac-iconline">
          <Spinner size={14} />
          <span>{line.text}</span>
        </p>
        {line.percent !== null && <Meter value={line.percent} max={100} label={line.text} />}
        {line.why && <p className="cli-fetch__why">{line.why}</p>}
      </div>
    );
  }
  return (
    <div className="cli-fetch">
      <SettingNote icon="alert">{line.text}</SettingNote>
      <Button
        size="sm"
        disabled={retry.isPending || !machine.online}
        loading={retry.isPending}
        onClick={() => retry.mutate({ machineId: machine.id, cli: shown })}
      >
        {t("common.retry")}
      </Button>
    </div>
  );
}

/** The arc the rider follows, in degrees of an ellipse under the band: from the sun (left) up over to the computer. */
const FROM = 212;
const TO = 328;
/** The ellipse, as shares of the band: half width, half height, and its center below the band's foot. */
const RX = 0.4;
const RY = 1.05;
const CY = 1.32;
/** Degrees a second while the size isn't known: the trip again and again. */
const LOOP_SPEED = 30;

/**
 * The download as an Orbit crossing (the Overview band's night, sun and dashed orbit): the agent the program comes for
 * rides the orbit from the sun to its computer carrying the maker's mark, as far along as the download is, or over and
 * over while its size isn't known. Decorative: the words under it say the same. Under reduced motion the rider stands
 * where the download is.
 */
function CliTrip({
  percent,
  cli,
  computer,
  agent,
}: {
  percent: number | null;
  cli: string;
  computer: string;
  agent: { id: string; name: string } | null;
}) {
  const band = useRef<HTMLDivElement>(null);
  const rider = useRef<HTMLSpanElement>(null);
  const target = percent;
  useEffect(() => {
    const box = band.current;
    const el = rider.current;
    if (!box || !el) return;
    const place = (deg: number) => {
      const rad = (deg * Math.PI) / 180;
      const w = box.clientWidth;
      const h = box.clientHeight;
      el.style.transform = `translate(${w / 2 + Math.cos(rad) * w * RX}px, ${h * CY + Math.sin(rad) * h * RY}px)`;
    };
    const still = prefersReducedMotion();
    let at = Number(el.dataset.at ?? FROM);
    const goal = target === null ? null : FROM + ((TO - FROM) * target) / 100;
    if (still) {
      place(goal ?? FROM);
      return;
    }
    let last = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (goal === null) {
        at += dt * LOOP_SPEED;
        if (at > TO) at = FROM;
      } else at += (goal - at) * Math.min(1, dt * 3);
      el.dataset.at = String(at);
      place(at);
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return (
    <div className="cli-trip" ref={band} aria-hidden="true">
      <Starfield stars={40} meteors seed={13} className="cli-trip__stars" />
      <span className="cli-trip__ring" />
      <span className="cli-trip__sun" />
      <span className="cli-trip__home">
        <Icon
          name={computer === "darwin" ? "computerMac" : computer === "windows" ? "computerWindows" : "computer"}
          size={20}
        />
      </span>
      <span className="cli-trip__rider" ref={rider}>
        {agent ? (
          <AgentAvatar agentId={agent.id} name={agent.name} size="md" framed={false} running />
        ) : (
          <span className="cli-trip__comet" />
        )}
        <ProviderLogo id={cli} size="sm" className="cli-trip__cargo" />
        <span className="cli-trip__tag">
          {CLI_PROGRAMS[cli] ?? cli}
          {percent !== null && ` · ${percent}%`}
        </span>
      </span>
    </div>
  );
}
