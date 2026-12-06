# 0272. A service through the browser: a third way to connect, and publishing that waits for a person

- Status: Accepted (built: the profile tied to a service, the connect dialog on the web and the phone, the agent's card, the publishing gate)
- Date: 2026-12-02
- Amends: ADR 0216 (a connector before the browser), ADR 0110 (browser profiles), ADR 0061 (`offer_connect_app`)
- Code: `packages/db/src/schema/browser.ts` (`browser_profiles.connector`), `packages/engine/src/connectors/sites.ts` (`CONNECTOR_SIGN_IN`, `signsInByBrowser`), `connectors/listing.ts` (`browserSignIn`, `connectorStates`' `byBrowser`), `browser/profiles.ts` (`createBrowserProfile`'s `connector`, `hasProfileComputer`), `browser/publish.ts` (`publishesOn`, `publishShownProblem`), `browser/tools.ts` (`browser_publish`, the gate in `plan`), `tools/connector-first.ts`, `setup-tools.ts`, `packages/client/src/lib/approval-words.ts`, `apps/web/src/components/browser/BrowserConnect.tsx`, `ConnectorCatalog.tsx`, `ActionCard.tsx`, `apps/mobile/src/features/connectors/BrowserConnectSheet.tsx`, `ServicePage.tsx`, `features/ai/OfferCard.tsx`

## Context

A service connects by a sign-in in one click, by a pasted key, or through Composio. Each needs something a person who isn't technical may not have: an app registered with the vendor (and, for Meta and TikTok, the vendor's review), an API plan, a key. Asked for X on a server where X is off, an agent could only say where the owner turns it on (ADR 0271 §8), and Instagram or WhatsApp without Composio answered that they aren't available at all.

The agents already use sites as a person does: their own browser (ADR 0040), shared logins as browser profiles a person signs in to once (ADR 0110), logins typed from the Vault without being read (ADR 0144), and a person who takes the screen over for a captcha or a code. What was missing was the door: nothing offered the browser as a way to connect a service, and a login made that way wasn't something the agent or the store knew as that service.

## Decision

1. **Three ways, one place.** A service with a sign-in page we know (`CONNECTOR_SIGN_IN`: X, Instagram, TikTok, Threads, Facebook, LinkedIn, YouTube, Pinterest, Reddit, WhatsApp, Telegram, Meta's business pages) lists `browserSignIn` in the catalog. Its dialog in the store offers "Use it in the browser" beside the sign-in or the key, as the second choice wherever those work, and as the only one where they don't (it stays listed without Composio for that).
2. **A browser connection is a browser profile that names its service.** `browser_profiles.connector` (nullable, a catalog id, refused for any other value). The dialog asks which computer keeps it (only where there is more than one that holds profiles), which agents may use it, says the two notes of §5 and §6, then makes the profile, gives the person control and opens the service's sign-in page in its live view. Everything else is ADR 0110's: grants, the turn, audit rows, deletion from the computer's page.
3. **The agent knows it.** The prompt's browsers line names the service a profile is signed in to. `connectorStates` reads a service the agent has a granted profile for as `usable` with `byBrowser`, so `find_tools` stops naming it as missing and `browserFirst` doesn't suggest a connector the person chose not to use.
4. **The agent offers it.** `offer_connect_app` for a service this server can't connect but the browser can posts the card; its button opens the browser way (on the phone, the service's page). With no computer that keeps logins it says a computer comes first, and where. A service the owner can still turn on (ADR 0271) says that first and the browser second.
5. **What goes out waits for a person.** On the sites of those services a step that posts, replies, sends, shares or buys (by the target's words in English, Portuguese, Spanish, French, German and Italian, or Enter after typing anything but a search) runs only inside `browser_publish`. Every other browser tool stops before running anything and tells the agent so. `browser_publish` is a sensitive tool: its card shows `where`, the exact `text` and the `media` (each `fill` must type words that are in `text`, so what was approved is what goes out), and the plan runs only once a person approves, by the agent's Approvals setting (ADR 0173: an agent set to never ask doesn't).
6. **Said before the first sign-in.** The dialog says that the site may limit automated use of an account, that agents act at a person's pace, and that a captcha or a code comes back to the person.

## Consequences

- No vendor app, review or key is needed to start, which is the point.
- It needs a computer for the agent, in single mode (profiles are single-mode only, ADR 0110 §8). A workspace without one is told so at the first step.
- Slower and less steady than an API, and an account can be challenged or limited by its site. The store keeps the API first wherever it exists.
- The gate reads words, so a site that labels its send button with an icon alone is caught by Enter after typing, not by a click. A false catch costs one approval, never a post.

## Alternatives considered

- **A new connection type (`auth_type = browser`).** It would repeat grants, the turn and deletion that profiles already have.
- **The agent's own browser, no profile.** One agent only, and a login nobody can see or remove from Settings.
- **Asking for approval on every click on those sites.** Too many cards for reading and browsing. The gate asks only where something leaves the account.
