import { type CSSProperties, useMemo } from "react";
import { cx } from "../cx";
import { useDawn } from "../hooks/useDawn";
import { HOSTING_CAST, type Hosting, teamSky } from "../sky/team";
import { Avatar } from "./Avatar";
import { ComputerPortrait } from "./Computer";
import { PixelSky } from "./PixelSky";

export type { Hosting };

/**
 * The choice of where a workspace lives, drawn: on the Cloud, day, the always-on server lit and the team up under it;
 * on one's own server, night, the laptop dark and the team asleep (they stop when it does). Turns from one to the other
 * with the dawn's motion (held still with reduced motion). `tall`: a window's side, the server over the team. `band`:
 * a strip over a sheet, side by side. Decorative: the words beside it say the same.
 */
export function HostingScene({ hosting, shape = "band" }: { hosting: Hosting; shape?: "band" | "tall" }) {
  const cloud = hosting === "cloud";
  const day = useDawn(cloud, { dusk: true });
  const options = useMemo(() => teamSky(day), [day]);
  return (
    <div className={cx("ac-hosting", `ac-hosting--${shape}`)} data-hosting={hosting} aria-hidden="true">
      <PixelSky options={options} />
      <div className="ac-hosting__row">
        <span className="ac-hosting__cast" data-awake={cloud ? "" : undefined}>
          {HOSTING_CAST.map((a, i) => (
            <span key={a.name} className="ac-hosting__agent" style={{ "--i": i } as CSSProperties}>
              <Avatar
                kind="agent"
                name={a.name}
                appearance={a.look}
                size="lg"
                framed={false}
                state={cloud ? "idle" : "sleeping"}
                expression={cloud ? "happy" : undefined}
              />
            </span>
          ))}
        </span>
        <span className="ac-hosting__trail" data-lit={cloud ? "" : undefined}>
          {[0, 1, 2, 3, 4].map((n) => (
            <i key={n} />
          ))}
        </span>
        <ComputerPortrait kind={cloud ? "linux" : "mac"} state={cloud ? "online" : "offline"} size={96} />
      </div>
    </div>
  );
}

/** Where the desktop app's first screen says a workspace can live: the Cloud, this computer, or one always on. */
export type Place = "cloud" | "here" | "box";

/** The orbit the Cloud's agent rides: a tilted ring under it, its far half faint, a satellite on the near half. */
function OrbitRing() {
  return (
    <svg className="ac-place__orbit" viewBox="0 0 130 45" aria-hidden="true">
      <ellipse className="far" cx="65" cy="22" rx="58" ry="13" transform="rotate(-6 65 22)" />
      <path className="near" d="M7.3 25.9a58 13 -6 0 0 115.4 -12.1" transform="rotate(-6 65 22)" />
      <circle className="moon" cx="104" cy="31" r="4" />
    </svg>
  );
}

/**
 * The desktop app's "Onde seu workspace vai ficar?" drawn (ADR 0066 §1, amended 2026-11-14): the team under the place
 * picked, day in every one: the Cloud as the Orbit agent riding its orbit, this computer as its portrait (`computer`),
 * one always on as the server tower. Decorative: the words beside it say the same.
 */
export function PlaceScene({
  place,
  computer = "mac",
  shape = "tall",
}: {
  place: Place;
  computer?: "mac" | "windows" | "linux";
  shape?: "band" | "tall";
}) {
  const options = useMemo(() => teamSky(1), []);
  return (
    <div className={cx("ac-hosting", `ac-hosting--${shape}`, "ac-place")} data-place={place} aria-hidden="true">
      <PixelSky options={options} />
      <div className="ac-hosting__row">
        <span className="ac-hosting__cast" data-awake="">
          {HOSTING_CAST.map((a, i) => (
            <span key={a.name} className="ac-hosting__agent" style={{ "--i": i } as CSSProperties}>
              <Avatar
                kind="agent"
                name={a.name}
                appearance={a.look}
                size="lg"
                framed={false}
                state="idle"
                expression={i === 1 ? "happy" : undefined}
              />
            </span>
          ))}
        </span>
        <span className="ac-hosting__trail ac-place__trail" data-lit="">
          {[0, 1, 2].map((n) => (
            <i key={n} />
          ))}
        </span>
        <span className="ac-place__subject" key={place}>
          {place === "cloud" ? (
            <span className="ac-place__brand">
              <Avatar
                kind="agent"
                name="Orbit"
                appearance={{ color: "sky", eyes: "round" }}
                size="xl"
                framed={false}
                state="idle"
                expression="happy"
              />
              <OrbitRing />
            </span>
          ) : (
            <ComputerPortrait kind={place === "here" ? computer : "linux"} state="online" size={96} />
          )}
        </span>
      </div>
    </div>
  );
}
