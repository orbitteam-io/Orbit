# 0311. The workspace's new look, behind a switch

- Status: Accepted (built for the web and the desktop app; the phone keeps its own layout)
- Date: 2026-12-10
- Amends: ADR 0260 (a team's sidebar: the tool column), ADR 0137 (where the right hand shows), ADR 0108 (Home)
- Code: the switch `apps/web/src/lib/shell-look.ts` (`useNewShellLook`, `setNewShellLook`, `installShellLook`, storage key `orbit.shell`); its toggles in the account menu (`AccountMenu` in `components/Sidebar.tsx`) and in Your account (`components/AccountSettings.tsx`); the top bar `components/ShellTop.tsx` (`TopTools`, `KeplerMark`); the areas' column and Kepler pinned in `components/Sidebar.tsx` (`areas`, `KeplerPinned`); Home `pages/HomePage.tsx` (`KeplerBrief`) and `components/CrewOrbit.tsx` (`more`); the look `apps/web/src/shell-look.css`; Kepler first in the palette's "ask" (`components/CommandMenu.tsx`)

## Context

A team's workspace put its tools on top of the conversations list, Kepler among the direct messages near its end and Settings behind the person's menu or a gear at the sidebar's foot. People had to look for the three things they use most: their navigator, what waits on them and the settings.

## Decision

1. **A switch, off by default, per device.** "Try the new look" in the person's menu and in Your account. Off, nothing changes. On, only a team's workspace changes: its sidebar and top bar on a desktop's width (a tablet and a phone keep theirs), and its Home at every width. A personal workspace keeps its layout.
2. **Areas in a labelled column.** The column of ADR 0260 stays beside the conversations, each tile with its name under its icon: Home, Inbox, the tools the person keeps in sight, More, then Agora, Settings and the collapse at its foot. The tools' block above the conversations goes, because the column holds every one of them. Collapsed, the column is the same as today's.
3. **Kepler pinned.** A glass card on top of the conversations: Kepler's face, "your navigator", the last thing said and the unread count. It is the same conversation as its row in Direct messages, which it takes the place of while the new look is on.
4. **The top bar.** The command field says "Ask Kepler, search, or go to anything" with Kepler's face, and the palette offers Kepler first when a question is typed. Before the person's menu: the inbox (with what waits on the person), help (the help pages, the feedback form where the server takes it, Go to) and settings.
5. **Home.** Kepler's brief heads the page: its face, one sentence of what waits and what works, and the ask under it with Kepler first. The crew's band shows how many more than ride it, a link to Team, so a crew of 30 reads whole.

## Consequences

- Every way in of the current look stays reachable, and turning the switch off brings it back as it was.
- The new look is one stylesheet scoped to what only it draws, so it cannot change the current look.
- When the new look is the default, a later decision removes the switch and the current look's duplicates, never the reverse.
