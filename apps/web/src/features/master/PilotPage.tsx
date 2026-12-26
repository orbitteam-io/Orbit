import { useAuthConfig } from "@cyryx-orbit/client";
import { can } from "@cyryx-orbit/client/lib/permissions";
import { productNames } from "@cyryx-orbit/ui";
import { Link, useRouterState } from "@tanstack/react-router";
import { lazy, Suspense, useLayoutEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import "./pilot.css";

const Desk = lazy(() => import("./Desk").then((m) => ({ default: m.Desk })));
const Lens = lazy(() => import("./Lens").then((m) => ({ default: m.Lens })));
const Dining = lazy(() => import("./Dining").then((m) => ({ default: m.Dining })));
const Team = lazy(() => import("./Team").then((m) => ({ default: m.Team })));
const Meetings = lazy(() => import("./Meetings").then((m) => ({ default: m.Meetings })));
const Growth = lazy(() => import("./Growth").then((m) => ({ default: m.Growth })));
const Commerce = lazy(() => import("./Commerce").then((m) => ({ default: m.Commerce })));
const Governance = lazy(() => import("./Governance").then((m) => ({ default: m.Governance })));
const Reports = lazy(() => import("./Reports").then((m) => ({ default: m.Reports })));

const names = {
  desk: ["Work with an Orbi", "Trabalhar com Orbi"],
  lens: [productNames.lens, productNames.lens],
  dining: ["Dining simulator", "Simulador de reservas"],
  team: ["Team", "Equipe"],
  meetings: ["Meetings", "Reuniões"],
  growth: ["Templates", "Modelos"],
  commerce: ["Travel & shopping", "Viagens e compras"],
  reports: ["Usage", "Uso"],
  governance: ["Governance", "Governança"],
};
type Section = keyof typeof names;
const sections = Object.keys(names) as Section[];

export function PilotPage({ requested }: { requested?: "lens" } = {}) {
  const { org, me } = useOrg();
  const { i18n } = useTranslation();
  const config = useAuthConfig();
  const visible = sections.filter(
    (k) =>
      org.pilotAllowed !== false &&
      config.data?.pilotSurfaces?.includes(k) &&
      (k !== "reports" || can(org, "view_usage")) &&
      (k !== "governance" || can(org, "administrator")),
  );
  return (
    <Pilot
      key={JSON.stringify([org.id, me.user.id, visible, requested])}
      requested={requested}
      orgId={org.id}
      orgName={org.name}
      locale={i18n.language}
      visible={visible}
      pending={config.isPending}
    />
  );
}

/** Changing workspace, person, enabled modules or page disposes all inputs. No selections in URL or storage. */
function Pilot({
  requested,
  orgId,
  orgName,
  locale,
  visible,
  pending,
}: {
  orgId: string;
  orgName: string;
  locale: string;
  requested?: "lens";
  visible: Section[];
  pending: boolean;
}) {
  const pt = locale.startsWith("pt");
  const [active, setActive] = useState(requested ? visible.find((s) => s === requested) : visible[0]);
  const [request, setRequest] = useState<string>();
  // A sidebar click can re-enter Lens from a different tab at the same URL.
  const entry = useRouterState({ select: (s) => s.location.state.openLensAt });
  const [lastEntry, remember] = useState(entry);
  useLayoutEffect(() => {
    if (lastEntry === entry) return;
    remember(entry);
    if (requested && visible.includes(requested)) {
      setActive(requested);
      setRequest(undefined);
    }
  }, [entry, lastEntry, requested, visible]);
  const props = { orgId, locale };
  const loading = <p role="status">{pt ? "Carregando…" : "Loading…"}</p>;
  const select = (section: Section, text?: string) => {
    if (!visible.includes(section)) return;
    setRequest(text);
    setActive(section);
  };
  const onBrief = visible.includes("desk") ? (text: string) => select("desk", text) : undefined;
  return (
    <div className="page page--list orbit-pilot">
      <header className="orbit-pilot__title">
        <div>
          <Link to="/org/$orgId/home" params={{ orgId }}>
            {orgName}
          </Link>
          <h1>{productNames.labs}</h1>
        </div>
        <span>{pt ? "Piloto" : "Pilot"}</span>
      </header>
      {pending ? (
        loading
      ) : !active ? (
        <p>{pt ? "Nenhum recurso piloto disponível nesta conta." : "No pilot features available on this account."}</p>
      ) : (
        <>
          <nav aria-label={pt ? "Recursos do piloto" : "Pilot features"} className="orbit-pilot__nav">
            {visible.map((id) => (
              <button
                key={id}
                type="button"
                aria-current={active === id ? "page" : undefined}
                onClick={() => {
                  if (id !== active) select(id);
                }}
              >
                {names[id][pt ? 1 : 0]}
              </button>
            ))}
          </nav>
          <div className="orbit-pilot__body" key={active}>
            <Suspense fallback={loading}>
              {active === "desk" && (
                <Desk
                  {...props}
                  initialBrief={request}
                  dining={visible.includes("dining")}
                  onLens={visible.includes("lens") ? () => select("lens") : undefined}
                />
              )}
              {active === "lens" && (
                <Lens
                  onBrief={onBrief}
                  desktopExport={visible.includes("desk")}
                  {...props}
                  onDining={visible.includes("dining") ? (text) => select("dining", text) : undefined}
                />
              )}
              {active === "dining" && (
                <Dining onBrief={onBrief} {...props} initialRequest={request} teamEnabled={visible.includes("team")} />
              )}
              {active === "team" && <Team {...props} />}
              {active === "meetings" && <Meetings {...props} onBrief={onBrief} />}
              {active === "growth" && <Growth {...props} />}
              {active === "commerce" && <Commerce {...props} />}
              {active === "reports" && <Reports {...props} />}
              {active === "governance" && <Governance {...props} />}
            </Suspense>
          </div>
        </>
      )}
    </div>
  );
}
