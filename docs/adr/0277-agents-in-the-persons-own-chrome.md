# 0277. Agents in the person's own Chrome: a browser extension and tabs shared by hand

- Status: Accepted (built: the extension, pairing, the socket, the four tools, the approval card's words)
- Date: 2026-12-04
- Amends: ADR 0258 §4 (the person's web browser is never driven through its accessibility tree: it still isn't; this is
  the one consented door), ADR 0272 §5 (the publishing gate covers these tabs too)
- Builds on: ADR 0040 (the agent browser), ADR 0054 (the screen layer: plans, targets in words, checks), ADR 0036 (a
  sign-in handed to another client by a one-time code), ADR 0250 (whose words count)
- Code: `apps/extension/*` (Manifest V3: `background.ts` the socket and the page driver over the Chrome DevTools
  Protocol, `snapshot.ts` the page as screen text, `panel.html`/`panel.ts` the side panel, `build.ts`),
  `packages/db/src/schema/chrome.ts` (`chrome_links`, migration 0379), `packages/engine/src/chrome/*` (`links.ts`
  pairing and tokens, `hub.ts` the live extensions and their shared tabs, `tools.ts` the tools), `apps/server/src/routes/chrome.ts`
  (`/api/chrome/v1/redeem`), `apps/server/src/routes/app/chrome.ts` (`…/chrome/links`), `apps/server/src/realtime/chrome.ts`
  (`/api/chrome/v1/socket`), web `pages/ChromeConnectPage.tsx` (`/chrome/connect`, `/chrome/connected`), client
  `lib/approval-words.ts` (`chrome_publish`)

## Context

The agents' browser runs on a computer of the workspace, usually a server: an automated Chrome on a datacenter
address. Some sites refuse to sign in there, X first among them: the login is blocked or loops through challenges a
person can't pass for the agent. The person is already signed in to those sites in their own Chrome, from their own
address. ADR 0258 kept the person's web browser out of reach on purpose: our web app runs there signed in as the
person, and an agent reading its tabs through the accessibility tree would reach everything in them.

## Decision

1. **An extension of ours, for the Chromium family first.** One Manifest V3 build (`apps/extension`) for Chrome, Edge,
   Brave, Opera, Vivaldi and Arc, its own code: it drives a tab through the DevTools Protocol (`chrome.debugger`), so
   its clicks and keys are the browser's own input, and the browser shows its own bar ("Orbit started debugging this
   browser") on every tab it holds. Its page reader runs in a world of its own (`Page.createIsolatedWorld`), never in
   the page's, and runtime events stay off. The driver sits behind one interface (`TabDriver`) with page scripts any
   driver shares (`src/driver/page.ts`): Firefox, which has no debugger API for extensions, gets a driver of content
   scripts next, and Safari one once the app is signed for Apple's store.
2. **Paired by a one-time code.** The panel's Connect opens `/chrome/connect` on the person's server; signed in there,
   they pick the workspace, the server makes a `chrome_links` row with a code (10 minutes, kept hashed) and the page
   moves to `/chrome/connected#code=…`. The extension reads that address from its own tab list, never from the page,
   redeems the code once at `POST /api/chrome/v1/redeem` (an extension's origin only) and keeps the token it gets
   (kept hashed by the server). A link is one person in one workspace; they see and remove theirs on the connect page,
   and a removed link closes its socket.
3. **Nothing is shared until the person shares it.** The panel's "Share this tab" hands one tab to the agents; the tab
   joins a tab group named Orbit and the panel lists it with Stop. Only shared tabs reach the server, by id, title and
   address. Closing a tab, Stop, or closing the panel's connection unshares it. Cookies, passwords and other tabs never
   leave the browser.
4. **One socket.** `/api/chrome/v1/socket` takes only an extension's origin; its first frame carries the token. The
   server's hub keeps the live links in this process with their shared tabs and sends commands to one tab at a time
   (the same command set the agent browser takes: `snapshot`, `click`, `fill`, `press`, `open`, `eval`…), so the plans,
   targets in words, checks and reports of ADR 0054 work unchanged on these tabs. One process holds the socket and
   runs the tools (`SERVER_ROLE=all`); a worker without the socket answers that the Chrome is not reachable from there.
5. **Only for the person whose Chrome it is.** `chrome_tabs`, `chrome_read`, `chrome_do` and `chrome_publish` are
   offered to a run only when the person behind it typed the request in Orbit (`typedPersonBehindCall`, ADR 0250) and
   has a live link in that workspace. A routine, an app's message or another person's request never reaches anyone's
   Chrome. They need `browser:use`, are refused in a confidential thread (not on the lock's list) and respect the
   agent's site allowlist and the outbound rules for `open`.
6. **What goes out waits for the person.** The gate of ADR 0272 §5 holds on these tabs: a step that posts, sends or
   buys on a service's site runs only inside `chrome_publish`, a sensitive tool whose card shows the exact words and
   what's attached. A step that names its element by ref is judged by that element's words, read from a fresh look of
   the tab (a ref not on the page counts as a send), so a ref can't pass for a target without words.
7. **No secrets typed.** There is no `type_secret` here: the person is already signed in, and a sign-in the agent
   needs is theirs to do in their own tab.

## Consequences

- X and other sites that refuse the agents' browser work through the person's own session, at no cost to the server.
- The work stops when Chrome closes or the computer sleeps; the tools say so and the agent asks the person.
- Chrome's debugging bar stays on while a tab is shared: the price of real input, and a visible sign.
- Publishing the extension in the Chrome Web Store is a one-time fee; until then it installs unpacked.

## Alternatives considered

- **The person's Chrome through the runner (the profile folder, or its DevTools port).** Chrome refuses remote
  debugging on the default profile, and it would reach every tab and cookie without a per-tab choice.
- **Content scripts on every site.** Their events are synthetic (`isTrusted` false), which X and others ignore, and
  they need access to every site at install.
- **A proxy through the person's address for the agents' browser (ADR 0237).** It fixes the address but not the
  automation flags nor the login itself.

## Addendum (2026-12-06): which browser a site goes to

Agents opened X and other sites of the person's own account in their own browser, on their computer, where nobody is
signed in and the site refuses automation, so the task failed even with the person's browser connected. Two rules now
say which browser a task goes to:

1. **In the prompt.** With the person's browser connected, the agent reads that it has two browsers: its own
   (`browser_*`) for research, public pages and its own accounts, the person's (`chrome_*`) for sites used with their
   account or that block the agent's browser (`PERSON_BROWSER_GUIDANCE` in `capabilities.ts`); without it, the browser
   section and the line on services with a web version point to the person's browser and how to connect it.
2. **In the Tool Gateway.** A call to the agent's own browser that opens a site of a service signed in to by hand
   (`CONNECTOR_SIGN_IN`, ADR 0272) opens nothing the first time in a conversation and answers with the way that works
   (`personBrowserFirst` in `tools/connector-first.ts`, code `browser.person_browser_first`): the person's tabs and
   their tools when connected, else the steps to connect the extension and share the tab. It runs after the native
   connector's suggestion (`browserFirst`), is skipped for a service the agent uses through a browser profile, and,
   like that suggestion, never blocks: opening the page again opens it, for a person who'd rather sign in in the
   agent's browser and for work nobody watches.

## Addendum (2026-12-07): X always goes to the person's browser

X answers "We've temporarily limited your login" to a sign-in from a browser on a server, so a browser profile
signed in there (ADR 0272) can't be made at all, and the second call that opened the page anyway led nowhere. A
service listed in `PERSON_BROWSER_ONLY` (`tools/connector-first.ts`, X for now) is the exception to both rules of
the addendum above: while the person's browser is connected, every call of the agent's own browser to its site
answers with the person's tabs and tools, never only the first; before it is connected, the first call says how to
connect it even when the agent has a profile for that service. Opening again still opens while nothing of the
person's is connected, for work nobody watches.
