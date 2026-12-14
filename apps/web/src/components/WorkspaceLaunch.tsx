import { useAuthConfig } from "@cyryx-orbit/client";
import { Icon } from "@cyryx-orbit/ui";
import { useNavigate } from "@tanstack/react-router";
import { Suspense, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { inDesktopApp, openWorkspaceLens } from "@/lib/desktop";
import { lazyDialog } from "@/lib/lazy-dialog";
import { useToast } from "@/lib/toast";
import { useNavDrawer } from "./NavDrawer";
import { useOrg } from "./org-context";

const Task = lazyDialog(() => import("./WorkspaceTask").then((m) => m.WorkspaceTask));
const Tour = lazyDialog(() => import("./arrival/WelcomeWizard").then((m) => m.WelcomeWizard));
declare module "@tanstack/react-router" {
  interface HistoryState {
    openLensAt?: number;
  }
}

export function WorkspaceLaunch({ rail }: { rail: boolean }) {
  const { org, me } = useOrg();
  if (org.deletion) return null;
  return <Launch key={JSON.stringify([org.id, me.user.id])} rail={rail} />;
}
function Launch({ rail }: { rail: boolean }) {
  const { org } = useOrg();
  const { i18n } = useTranslation();
  const pt = i18n.language.startsWith("pt");
  const title = pt ? "Iniciar tarefa" : "Start task";
  const config = useAuthConfig();
  const lens = org.pilotAllowed !== false && !!config.data?.pilotSurfaces?.includes("lens");
  const nav = useNavigate();
  const drawer = useNavDrawer();
  const toast = useToast();
  const [view, open] = useState<"task" | "tour" | null>(null);
  // Keep the user's draft in memory across the tour, never across accounts.
  const [draft, setDraft] = useState({ agentId: "", text: "" });
  const last = useRef<{ agentId: string; body: string; clientId: string } | null>(null);
  const [busy, wait] = useState(false);
  const running = useRef(false);
  const live = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const startLens = async () => {
    if (!lens || running.current) return;
    drawer?.close();
    running.current = true;
    wait(true);
    try {
      if (inDesktopApp()) {
        const result = await openWorkspaceLens(org.id, pt);
        if (!live.current || result === "opened" || result === "cancelled") return;
        toast.show(
          pt
            ? "O seletor do desktop está indisponível. Use o Lens no Workspace."
            : "Desktop selection is unavailable. Use Lens in the workspace.",
        );
      }
      if (live.current)
        await nav({
          to: "/org/$orgId/pilot",
          params: { orgId: org.id },
          search: { tool: "lens" },
          state: { openLensAt: Date.now() },
        });
    } finally {
      running.current = false;
      if (live.current) wait(false);
    }
  };
  const close = () => open(null);
  return (
    <>
      <div className="ow-launch">
        <button
          type="button"
          className="ow-start"
          aria-label={title}
          title={title}
          aria-haspopup="dialog"
          onClick={() => {
            drawer?.close();
            open("task");
          }}
        >
          <Icon name="plus" size={16} />
          {!rail && <span>{title}</span>}
        </button>
        {lens && (
          <button
            type="button"
            className="ow-lens"
            aria-label="Orbit Lens"
            title={pt ? "Orbit Lens · Perguntar sobre a tela" : "Orbit Lens · Ask about the screen"}
            disabled={busy}
            aria-busy={busy}
            onClick={() => void startLens()}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              width="17"
              height="17"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            >
              <path d="M2 7V4a2 2 0 012-2h3m6 0h3a2 2 0 012 2v3m0 6v3a2 2 0 01-2 2h-3m-6 0H4a2 2 0 01-2-2v-3" />
              <circle cx="10" cy="10" r="3.3" />
            </svg>
            {!rail && <span>Lens</span>}
          </button>
        )}
      </div>
      <Suspense fallback={null}>
        {view === "task" && (
          <Task close={close} tour={() => open("tour")} draft={draft} setDraft={setDraft} last={last} />
        )}
        {view === "tour" && <Tour replay onDone={close} />}
      </Suspense>
    </>
  );
}
