import type { Me, OrgSummary } from "@cyryx-orbit/client";
import { isPersonal } from "@cyryx-orbit/client/lib/workspace-mode";
import { OrbitBodies } from "@cyryx-orbit/ui";
import { createContext, type ReactNode, useContext, useMemo } from "react";
import { useNewShellLook } from "@/lib/shell-look";

interface OrgContextValue {
  org: OrgSummary;
  me: Me;
}

const OrgContext = createContext<OrgContextValue | null>(null);

export function OrgProvider({ org, me, children }: OrgContextValue & { children: ReactNode }) {
  // Stable across the layout's re-renders (every navigation): every row and avatar reads it.
  const value = useMemo(() => ({ org, me }), [org, me]);
  const preview = useNewShellLook();
  return (
    <OrgContext.Provider value={value}>
      <OrbitBodies.Provider value={preview && !isPersonal(org)}>{children}</OrbitBodies.Provider>
    </OrgContext.Provider>
  );
}

/** The current organization and the signed-in person, inside `/org/$orgId/*`. */
export function useOrg(): OrgContextValue {
  const value = useContext(OrgContext);
  if (!value) throw new Error("useOrg must be used inside an organization route");
  return value;
}

/** The same, or null outside a workspace's context (the onboarding's first steps). */
export const useOrgIfAny = () => useContext(OrgContext);
