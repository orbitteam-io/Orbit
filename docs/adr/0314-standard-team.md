# 0314. Every new workspace starts with the standard team

- Status: Accepted
- Date: 2026-12-11
- Extends: [ADR 0275](0275-expert-playbooks.md) (expert playbooks), [ADR 0264](0264-first-agents-from-the-persons-own-ai.md) (first agents)
- Code: `packages/tokens/src/crew.ts`, `packages/engine/src/standard-crew.ts`, `addStandardCrew` and the `crew`
  template in `packages/engine/src/team-templates.ts`, `STANDARD_CREW_JOB` in `standing.ts`, `saveOnboarding` in
  `organizations.ts`, `playbooks/library/research-analyst.ts`, `packages/client/src/lib/first-areas.ts`, web
  `components/team/CrewOffer.tsx`, phone `features/team/CrewEntry.tsx`

## Context

A new workspace met Kepler and the one agent its onboarding made, then had to build the rest of its team by hand.
Orbit's own art already shows a team: Kepler, the navigator, with Argo (engineering), Vega (finance), Lyra
(research), Orion (product), Nova (marketing) and Cosmo (support). A person should find that team at work on day
one, each member a senior specialist of its field, and know who to ask for what.

## Decision

1. **The standard team.** Six Orbis beside Kepler, defined once in `STANDARD_CREW` (key, area, look) and read by the
   engine and both apps. Each is made like any agent of a team card: its own role, line and first task in the
   workspace's language, instructions of its craft (`crewInstructions`: how it thinks, what it delivers, how the team
   works, when to ask first) and two or three playbooks picked for it (`CREW_PLAYBOOKS`). The craft is the field's
   public methods in our own words: no person's name, no imitated voice, no claimed endorsement (ADR 0275).
2. **When to ask.** Every member reads, researches and drafts without asking; shows a draft through `ask_user`
   before anything leaves the workspace, costs money or can't be undone; uses `request_approval` when another person
   decides; waits on Orbit's own approval cards; and names a button only when the app gave it its label.
3. **When it joins.** Finishing the onboarding (`saveOnboarding` with `finished`, the first time) queues one
   `crew.standard` job per workspace. Its handler makes the members still missing through the right hand's team card
   (`checkTeam`, `createTeamNow`), already made and undoable, under the finishing person's `create_agents`.
   A member counts as there when an agent of its name exists (case and accents aside), so the onboarding's first
   agent of an area the team covers is that member, never a second one. No channels and no routines are made.
4. **Areas take the team's names.** The onboarding's areas the team covers use that member's name and look (support
   Cosmo, finance Vega, marketing Nova, tech Argo); the others take names no member has.
5. **Existing workspaces change only when asked.** The team gallery lists "Standard team" first while a member is
   missing; the Team page (web) and the Agents tab (phone) offer "Add the standard team" to whoever may create agents,
   with "Not now" remembered per workspace on that device. Nothing is added on its own to a workspace made before.
6. **The hello.** The team's hello seats the members in #general, each with its own line.
7. **Research.** A new playbook, `research-analyst`, covers desk and market research for Lyra and Orion.

## Consequences

- No migration: the job, the card and the template use what exists.
- A workspace that renamed or deleted a member gets it again only through the offer, never on its own.
- Seven agents on day one cost nothing until they work; each works on the workspace's AI like any other agent.
