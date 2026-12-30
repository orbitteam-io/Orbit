import { createContext, type ReactNode, useContext } from "react";

const Locale = createContext(false);

export function PointLocale({ pt, children }: { pt: boolean; children: ReactNode }) {
  return <Locale.Provider value={pt}>{children}</Locale.Provider>;
}

export function usePointText() {
  const pt = useContext(Locale);
  return (en: string, br: string) => (pt ? br : en);
}
