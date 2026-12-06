import type { ScreenKind } from "@cyryx-orbit/client";
import type { IconName } from "@cyryx-orbit/ui";

// The cards' words by screen, shared with the phone (`@cyryx-orbit/client/lib/browser-card`).
export { screenT } from "@cyryx-orbit/client/lib/browser-card";

export const screenIcon = (screen: ScreenKind): IconName => (screen === "desktop" ? "computer" : "globe");
