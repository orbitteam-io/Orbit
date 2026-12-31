export type BrowserStartProvider = "google" | "apple";
export const isBrowserStartProvider = (v: unknown): v is BrowserStartProvider => v === "google" || v === "apple";
