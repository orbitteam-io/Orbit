# Changelog

What changes in each version of Orbit, newest first. Versions follow
[Semantic Versioning](https://semver.org): `MAJOR.MINOR.PATCH`, tagged `vX.Y.Z` on `main`, each with
its page under GitHub Releases that repeats its section here. How a version is cut is in
[CONTRIBUTING.md](CONTRIBUTING.md#commits-versions-and-releases).

## Unreleased

### Added

- Edit a self-contained HTML screen on the canvas or create a copy with editable layers. The original stays intact. Some CSS effects may differ.
- Request a preview of a public HTTPS link in chat. Opening a conversation does not fetch the link.
- In a private conversation, an Orbi can use the names and dates of recent recipients to clarify who you mean. Past messages grant no permission to send again.
- Create a task from a message or thread reply, preview who can see it and return to the source. Retrying the same conversion reuses the task.

### Fixed

- Restored missing translations for dashboard search and marketplace recommendations.
- Channel leads skip duplicate handoff alerts and recheck access before sharing a report.

### Changed

- The README walks through a client request and explains Cloud invitations, AI costs, extra seats and mobile availability.

## 1.0.0 (2026-12-11)

The first public version: Orbit's source opens to read, study and try under the PolyForm Noncommercial
License, and Orbit Cloud opens by invitation.

### Added

- The private desktop pilot can review and apply an Orbi’s proposed mouse and keyboard actions in a selected area, with per-task or remembered permission and a stop shortcut (ADR 0316).
- Each of a person's WhatsApp agents can answer as one of their Orbit agents, up to five chats, with one PIN
  across them (ADR 0281 addendum).
- Every agent's face is one of seven painted Orbis, chosen by its color, with thirteen expressions
  made from each painting's own eyes, a manner of its own at rest and a serious look at work; the
  phone bundles the pictures and draws them through Skia (ADR 0280).
- Stickers, the small scenes of runs, tools, approvals and search, the engines' portraits, the
  agent app and tab icons and the team photo draw the painted Orbis too.
- The top bar is a live night sky band of six scenes.
- A person's reply starts on the computer they chose, and a short wait reads as thinking.
- The workspace answers: Orbis react to approvals, finished and failed tasks, empty screens
  invite a first step, a first visit is an arrival with the crew waving, the Overview sky follows
  the hour, and an optional focus mode (ADR 0280 addendum).
- Kepler is born with a skill that pulls a team's decision rules out of its conversations.
- Fly-bys see meetings coming and tasks gone quiet, and Kepler's day card shows the day ahead
  (ADR 0276 addendum).
- Edit before send: whoever decides an approval may rewrite the words it sends and approve their
  own version (ADR 0282).
- Writing style: when its person asks, an agent writes from a mailbox the way that person writes
  (ADR 0284).
- The official Orbit logo in every installed app: phone, desktop, web, installer and emails.
- Talk to your workspace's assistant from WhatsApp: make an agent in WhatsApp (Settings › Agents),
  paste its API key in Settings › Notifications, and the assistant reads and answers you there,
  with files, voice notes, a PIN for sensitive acts and the app as fallback. Off unless the
  server sets `WHATSAPP_AGENTS=on` (ADR 0281).
- Talk to your workspace's assistant from Instagram: Link in Settings › Notifications opens the
  chat with Orbit's Instagram account carrying your code, you send any message and confirm it's you,
  and the assistant answers there within Instagram's 24 hours, the app taking over after. Off unless
  the server sets the four `INSTAGRAM_*` settings (ADR 0283).
- The Handbook is the team's second brain: notes from the app, messages, the browser extension,
  the phone's share sheet and imports (Notion, Obsidian, Google Docs, files) become pages; My notes
  stay private; Ask answers from the pages and notes with their sources; a daily and weekly brief
  (ADR 0310 and its addendum).
- Build with Kepler: a few optional questions and a website, and Kepler starts the Handbook with
  the person in their DM.
- Memory learns on a Claude or ChatGPT plan, with no provider key.
- When an agent's whole kind of plan is at its limit, another plan answers, with one line saying so.
- An Orbi waiting on someone shows it on its face, and hovering one says what it does.
- A new look for the workspace, behind a switch on each device: a column of areas, Kepler pinned,
  settings and search in a top bar, Home led by Kepler's brief (ADR 0311).
- A workspace opens on a cinematic scene with Kepler large and alive.
- Every app's About screen links the source code of the exact version that runs
  (`SOURCE_REVISION`).

### Changed

- A message kept as a note ends with who said it, where and when in the language of who kept it, not
  always in English (ADR 0310).
- Every email looks like the workspace: the official Orbit picture on top, the app's white and
  graphite cards, the painted Orbis over the planet's horizon and stars over the page, in light
  and dark (ADR 0069 addendum).
- An email sent from a request comes in the language the site or app shows.
- ChatGPT and Claude sign-in say what each wait is, where a code is, and what to do when a sign-in
  fails; a plan signed in on the cloud computer takes its owner's agents there.
- The person's own computer comes first, and nobody waits for room on a shared one.
- X always goes through the person's own browser while it is connected.
- A painted Orbi is the painting alone, framed on a smooth night in its color; at work its orbit
  glyph and crew card breathe a light.
- A plan connected for one agent is shared with the person's other agents that have no AI yet,
  unless the request says only that agent.
- The onboarding counts its steps once, from the first to the AI, fits a 1280x800 or 1366x768
  screen without inner scrolling, and keeps the confetti for when the AI is on.
- Connecting an agent's AI from its setup card opens the AI dialog in place.
- Asking for a plan without a computer says why a plan needs one.
- The README opens with the crew at work, a short animated demo and the founding price.
- Orbit's source is public under the PolyForm Noncommercial License 1.0.0: free for personal,
  study and nonprofit use, with a commercial license for every business use (ADR 0313, supersedes
  0274 and 0312's license).
- Plain labels in every language: Home, Team, Routines, Knowledge, Dashboards, Monitor and the rest.
- Needs you folds repeats of one notice from one author into a single row.
- A squad keeps the supervisor picked for it, and agents join a squad without dragging.
- Crew's numbers and labels match what the agents really do.

### Fixed

- A computer the person lets in serves their own agents that had none, so the plan step no longer
  asks for a computer again, and the same computer's older join requests expire.
- A computer's request to join stays in sight while the onboarding goes on, with "Let it join".
- The phone's sticker test draws the engine planet whatever loader another test file left behind.
- Proposing an agent again after asking to remove its namesake works, and a deleted agent's name is
  free again.
- With reduced motion, the entering scene's ships hold still too.
- The launch glass keeps its blur in Chrome and Firefox, a new agent keeps its name while it is
  made, and the sign-in page names Orbit to screen readers.

## Foundation

The first commit, "Orbit: the foundation", holds the whole product as it stood before versions
were tagged: the server, the web, desktop and phone apps, the browser extension, the runner for
agents' computers, the billing hooks and the docs in `docs/`.
