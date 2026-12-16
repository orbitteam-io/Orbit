import { useAuthConfig } from "@cyryx-orbit/client";
import { Icon } from "@cyryx-orbit/ui";
import { createContext, lazy, type ReactNode, Suspense, useContext, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "./org-context";

const Room = lazy(() => import("./OrbiCallRoom"));
type Invite = { channel?: boolean; channelId: string; ids: string[]; name: string };
const Call = createContext<((invite: Invite) => void) | null>(null);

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
        {children}
      </SharedRoom.Provider>
      {invite && (
        <Suspense fallback={null}>
          <Room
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

export function OrbiCallButton({ ids, name, channelId, channel, onOpen }: Invite & { onOpen?: () => void }) {
  const open = useContext(Call);
  const { i18n } = useTranslation();
  if (!open || !ids.length) return null;
  const pt = i18n.language.startsWith("pt");
  const label = onOpen
    ? pt
      ? "Ligar novamente"
      : "Call again"
    : pt
      ? "Chamar Orbis por voz"
      : "Voice call with Orbis";
  return (
    <button
      type="button"
      className={onOpen ? "ocr-again" : "ac-btn ac-btn--ghost ac-btn--icon channel__icon"}
      title={label}
      aria-label={label}
      onClick={() => {
        onOpen?.();
        open({ ids, name, channelId, channel });
      }}
    >
      {onOpen ? (
        label
      ) : ids.length === 1 ? (
        <Icon name="phone" size={18} />
      ) : (
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <path d="M2 9v2m4-6v10m4-13v16m4-12v8m4-6v4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      )}
    </button>
  );
}
