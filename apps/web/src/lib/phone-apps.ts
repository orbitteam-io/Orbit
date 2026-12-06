/**
 * The phone apps' public pages, each set only once that app is live in its store: until then its button shows
 * disabled with "Soon", so no page links to a listing that doesn't exist. The Android app's page on Google Play is
 * `https://play.google.com/store/apps/details?id=com.cyryxlabs.orbit.app` (the package in apps/mobile/app.config.ts);
 * the app signs in to any server.
 */
const GOOGLE_PLAY: string | null = null;

/** The iPhone app's public page (App Store, or a TestFlight public beta while it has none). */
const APP_STORE: string | null = null;

export interface PhoneStore {
  id: "appStore" | "googlePlay";
  /** The store's name, an i18n key. */
  label: "openOnPhone.appStore" | "appsDownload.googlePlay";
  /** The store's page; null while the app isn't live there (shown disabled, "Soon"). */
  href: string | null;
  /** The maker's mark drawn beside the label (`ProviderLogo`). */
  mark: "apple" | "android";
}

/**
 * Where to get the phone apps, iPhone first. Both are offered on every server; `links` overrides the pages (tests).
 */
export function phoneStores(links: { appStore?: string | null; googlePlay?: string | null } = {}): PhoneStore[] {
  return [
    {
      id: "appStore",
      label: "openOnPhone.appStore",
      href: links.appStore === undefined ? APP_STORE : links.appStore,
      mark: "apple",
    },
    {
      id: "googlePlay",
      label: "appsDownload.googlePlay",
      href: links.googlePlay === undefined ? GOOGLE_PLAY : links.googlePlay,
      mark: "android",
    },
  ];
}

/** `phoneStores` for the pages that offer them. */
export function usePhoneStores(): PhoneStore[] {
  return phoneStores();
}
