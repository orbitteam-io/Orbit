# 0269. The workspace's frame: a top bar, the sidebar, the page and "Needs you"

- Status: Accepted
- Date: 2026-11-30
- Amends: ADR 0260 §1 (the tool column is the collapsed sidebar; expanded, the tools are the list's first rows), ADR
  0122 §5 (the app is dark until the person picks light or the system's theme)
- Code: web `components/ShellTop.tsx`, `components/NeedsYou.tsx`, `components/Sidebar.tsx` (the tools' rows, the
  foot's Agora, Settings and collapse), `routes/org.$orgId.tsx`, `layout.css` (the frame), `lib/theme.tsx` and
  `index.html` (dark by default); ui `components/Avatar.tsx` (agents unframed), `components/PresenceBadge.tsx`,
  `sky/engine.ts` (a blended field); tests `apps/web/test/sidebar-*.test.tsx`, `routes.test.tsx`

## Context

Orbit's screens are where people watch agents work and answer what the agents ask of them. A workspace needs one
place to jump anywhere or ask any agent, a list of its conversations and agents with their state, and what waits on
the person always in sight, whatever page is open.

## Decision

1. **A top bar across the window** (52px): Orbit's mark (to Overview), the workspace and its menu, the command field
   in the middle (Go to, or ask an agent: the palette, also ⌘K) and the person's menu at the end. A personal
   workspace keeps its person on top of its list (ADR 0159), so its bar holds the mark and the command field. A phone
   has its own bar and the person's menu in the drawer.
2. **The sidebar** under it: the tools first (Overview, the inbox, the tools the person keeps in sight, More), then
   Favorites, Channels and Direct messages with the agents, and a foot with Agora, Settings and the collapse.
   Collapsed, it is the column of ADR 0260 §1, icons with their names in tips.
3. **"Needs you"** at the right edge (300px, from 1200px wide), beside every page but Overview, which leads with the
   same list: approvals, answers, decisions, widgets that stopped and mentions, from the lists the inbox reads (ADR
   0218), each with its action, and the way to the rest.
4. **One flat surface** split by hairlines: the page is not a sheet inset on the sidebar's paper.
5. **Dark by default.** With nothing picked the app is dark; light and the system's theme are choices.
6. **Agents stand on their own**: the planet with its satellite, no tile behind it (`framed` asks for one). Presence
   is a round dot. Skies are a soft blended field, with nothing drifting across them.

## Consequences

Every page gets the same frame; the command field is always one click away. On a 1280px window the page keeps about
680px beside the sidebar and "Needs you"; below 1200px the column hides and the inbox holds the same list.
