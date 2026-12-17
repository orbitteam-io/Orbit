import { useAuthConfig } from "@cyryx-orbit/client";

import { createContext, lazy, type ReactNode, Suspense, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "./org-context";

const Room = lazy(() => import("./OrbiCallRoom"));
type Invite = { people?: () => void; channel?: boolean; channelId: string; ids: string[]; name: string };
const Call = createContext<((invite: Invite) => void) | null>(null);

const Surface = createContext<((node: HTMLDivElement | null) => void) | null>(null);
export function CallSurface({ channelId }: { channelId: string }) {
  const ref = useContext(Surface);
  return ref ? <div ref={ref} className="oc-surface" data-channel={channelId} /> : null;
}
export function Handset() {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 3h2l2 5-2.5 2.5a15 15 0 0 0 6 6L16 14l5 2v2a3 3 0 0 1-3.4 3A18 18 0 0 1 3 6.4 3 3 0 0 1 6 3Z" />
    </svg>
  );
}
const SharedRoom = createContext<{ channelId?: string; resume: () => void } | null>(null);
export function useSharedRoom(channelId: string) {
  const room = useContext(SharedRoom);
  return room?.channelId === channelId ? room.resume : undefined;
}
export const useOrbiCallsEnabled = () => useContext(Call) !== null;

export function OrbiCallHost({ children }: { children: ReactNode }) {
  const { org, me } = useOrg();
  const config = useAuthConfig();
  if (org.pilotAllowed === false || !config.data?.pilotSurfaces?.includes("lens")) return children;
  const scope = org.id + "/" + me.user.id;
  return (
    <ScopedHost key={scope} orgId={org.id}>
      {children}
    </ScopedHost>
  );
}

function ScopedHost({ orgId, children }: { orgId: string; children: ReactNode }) {
  const [surface, setSurface] = useState<HTMLDivElement | null>(null);
  const [invite, setInvite] = useState<Invite>();
  const [shared, setShared] = useState(false);
  const [compact, minimize] = useState(false);
  return (
    <Call.Provider
      value={(next) => {
        setInvite((current) => current ?? next);
        minimize(false);
      }}
    >
      <SharedRoom.Provider value={{ channelId: shared ? invite?.channelId : undefined, resume: () => minimize(false) }}>
        <Surface.Provider value={setSurface}>{children}</Surface.Provider>
      </SharedRoom.Provider>
      {invite && (
        <Suspense fallback={null}>
          <Room
            surface={surface?.dataset.channel === invite.channelId ? surface : null}
            onShared={setShared}
            orgId={orgId}
            {...invite}
            compact={compact}
            minimize={minimize}
            close={() => setInvite(undefined)}
          />
        </Suspense>
      )}
    </Call.Provider>
  );
}

export function OrbiCallButton({ ids, name, channelId, channel, people, onOpen }: Invite & { onOpen?: () => void }) {
  const open = useContext(Call);
  const { i18n } = useTranslation();
  if (!open || !ids.length) return null;
  const pt = i18n.language.startsWith("pt");
  const label = onOpen
    ? pt
      ? "Ligar novamente"
      : "Call again"
    : pt
      ? "Chamar Orbis por voz ou vídeo"
      : "Voice or video call with Orbis";
  return (
    <button
      type="button"
      className={onOpen ? "ocr-again" : "ac-btn ac-btn--ghost ac-btn--icon channel__icon"}
      title={label}
      aria-label={label}
      onClick={() => {
        onOpen?.();
        open({ ids, name, channelId, channel, people });
      }}
    >
      {onOpen ? label : <Handset />}
    </button>
  );
}
