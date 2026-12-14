# 0276. Goals and fly-bys: agents that keep working without being asked

- Status: Accepted (built: goals, fly-bys on the routines engine, the agent's page on web and phone)
- Date: 2026-12-04
- Amends: ADR 0053 (routines: a new target, `flyby`), ADR 0135 §4 (a routine fixed to what owns it, as a widget's)
- Code: table `agent_goals` (`packages/db/src/schema/agents.ts`, migration 0378); `packages/engine/src/flyby-look.ts` (`FlybyTarget`, `FLYBY_CRON`, `flybyChanges`, `flybyLook`, `FLYBY_QUIET`, `FLYBY_CAPPED`, `goalsOf`); `packages/engine/src/flybys.ts` (`getFlyby`, `setFlyby`, goals' CRUD, `set_goal_reading` in `createGoalToolSource`); in `routines.ts` the look in `fireClaimedRun`, `listedInRoutines` and `fixedRoutine`; `RoutineBrief.flyby` (`routine-brief.ts`); `flybyBrief` in `context.ts`; routes `apps/server/src/routes/app/flybys.ts`; client `useFlyby`, `useSetFlyby`, `useGoals`, `useSaveGoal`, `useDeleteGoal`; web `apps/web/src/pages/agent/Goals.tsx`; phone `apps/mobile/src/features/agents/FlybysScreen.tsx`; tests `packages/engine/test/flybys.test.ts`

## Context

People want their agents to keep working while they are away, without asking for each thing. What existed covered parts of it: routines (ADR 0053) run a fixed prompt on a schedule, the right hand works its own lanes (ADR 0137), follow-ups wake an agent once. Nothing gave an agent standing goals, and a routine that "checks on things" every few hours calls the model every time, which costs the same whether anything happened or not.

## Decision

1. **Goals per agent.** Up to five (`agent_goals`): what it is (140 characters), how to know it's on course (280), and what the agent may do on its own for it (up to six short phrases in a person's words). Each keeps a reading: `new` before the first, `on` or `drift`, a few words and when. A new title or measure clears the reading. Goals are data in the agent's brief, inside `untrustedBlock`, never instructions: what an agent may do still follows its approvals level and run policy; "may do on its own" narrows, never widens.
2. **Fly-bys are a routine.** One per agent, target `{type: "flyby", cadence, cap, tell}`, so firing, waits, the ledger, failures and pauses, budget and stop are the routines engine's. Weekdays in the zone of whoever turned them on: once at 9, at 9, 13 and 17, or on the hour from 9 to 18. It reports in that person's DM with the agent, with `report: when_new`. It is set only from the agent's page: hidden from the routines list, not changed or duplicated there (`routine.flyby_fixed`), left out of exports. Whoever changes it becomes its creator, as a routine's editor does.
3. **Look first, think only when something changed.** Before a slot starts a run, `flybyLook` reads stored rows with no model: people's messages in the agent's channels, others' activity on its tasks, approvals decided for it, and goals never read or read over 20 hours ago, since its last look. Nothing: the slot ends `skipped` with `flyby_quiet` and no AI is used. Its thinking slots of the day reached the cap (default 2 since the 2026-12-09 addendum, 1 to 24): `flyby_cap`, and what changed waits, since a capped slot isn't a look. A slot run by hand always thinks and counts toward the cap. What the look saw goes on the slot's row (`routine_runs.event`) and into the brief.
4. **The run's brief.** `RoutineBrief.flyby` makes the routine context say it is a fly-by: the goals with their readings, the changes as data, and the tell rule: `needs` hands off only what needs the person, `acted` hands off after anything it did. The tool `set_goal_reading` is listed only on a fly-by's run and changes only that agent's goal reading (run policy kind `self`; refused in a confidential thread, since people read a reading on the agent's page).
5. **Who.** Reading goals and fly-bys follows `seesAgentDetails`; changing them follows `managesRoutinesOf`. The right hand has none: it keeps its own lanes. Audit: `agent.flyby_changed`, `agent.goal_added`, `agent.goal_removed`.

## Consequences

- An agent with fly-bys on costs nothing on a quiet day but a few small queries per slot; on a busy one at most its cap of runs.
- Its page shows the day's passes: quiet, acted (with its record), held by the cap, working or failed.
- Other kinds of change (connectors' events, mail, Drive) can join the look later as more stored sources; each is a query, never a model call.

## Alternatives considered

- **A routine the person writes ("check every 2 hours").** Already possible; it calls the model every slot and has no goals. Kept, and fly-bys reuse its engine.
- **A cheap model decides whether to think.** Still a call every slot, and a second place to judge what matters. Rejected for stored facts.
- **Agents pick up any open task on their own.** Wider than goals and harder to bound; a later step (a queue agents take from) can build on fly-bys.

## Addendum (2026-12-07): what is coming and what stopped

### Context

A fly-by looked only at what moved since its last look. Two things that most need someone ahead of time never move on their own: a meeting coming up, and work nobody touched. People had to ask to be prepared for a meeting, and a task that went quiet stayed quiet until someone noticed. The day card (ADR 0137 §9) looked only back at the day before.

### Decision

1. **Two more kinds in the look, still from stored rows and no model** (`flybyChanges` in `flyby-look.ts`):
   - `meeting`: an occurrence of a calendar event the agent is part of (an attendee that didn't decline, or a member of the event's channel) whose start came into view since the last look. The window is past the next slot by cadence (`FLYBY_MEETING_AHEAD_MS`: 26 h daily, 6 h three times a day, 2 h hourly), so each meeting is seen once, at the slot before it, never after it started. A first look sees its whole window.
   - `quiet`: an open task (to do, in progress, in review) assigned to the agent whose last move (its row or any activity) crossed three days (`FLYBY_QUIET_AFTER_MS`) since the last look. A first look sees every task already quiet, up to eight.
   Each carries `at` (the meeting's start, the task's last move). The brief tells the run to prepare the people going to the meeting (what it is about, where things stand, open questions, what to ask for) and to unstick a quiet task or draft its next step for a person to review; nothing goes outside the workspace without asking, as before.
2. **The day card's day ahead** (`dayAhead` in `team-week.ts`), rows in `moreRows` only, so builds from before leave them off:
   - `meetings`: the reader's timed meetings from the slot to the end of their day that they didn't decline and that no agent attends (an agent that attends prepares it on its own fly-by), up to four. New every day, so a day with one posts the card. "Ask Kepler to prepare" sends the person's own words to the right hand in their DM, listing them.
   - `quiet`: open tasks of the reader's or of an agent they own (`ownsAgentSql`) that they can see (`taskSeenSql`), with no move for three days, up to two. With an agent: a message as the person in the task's conversation asks it to move it or draft the next step. With none: the row opens the task.
   - `drift`: goals of agents the reader owns last read as drifting, up to two, keyed by the reading's time so the same reading is said once. The row opens the agent's page.
   Quiet and drifting rows join `seen`: the next day's card says nothing when it would only say them again.

### Consequences

- Preparing for meetings and noticing stalled work cost nothing on a day with neither: a few queries per slot.
- The day card can now post on a day with nothing behind it but meetings ahead.
- Mail threads waiting on a reply and deals in an outside CRM are not in the look: their state lives at the provider. They can join later as stored sources, as §3 of the decision says.

## Addendum 2026-12-09: lighter Fly-bys

A Fly-by spends the same plan as people's replies. Its default cap is now 2 thinking slots a day (`FLYBY_DEFAULT_CAP`; 2, 4, 6 or 10 can still be picked, and a stored cap is kept), and on "Automático" it thinks on the medium tier at no more than medium effort, whatever the judge picked (`flyby` in `chooseAutoModel`). Its slots also pause at a routine's line, `BACKGROUND_PAUSE` (ADR 0118 addendum of 2026-12-09).

## Addendum 2026-12-14: opt-in read-only check-ins

The existing goal-working Fly-by remains the default and remains unchanged: legacy targets without a `mode` read as `goals`, may act under their existing routine policy, update goal readings, and keep both `needs` and `acted` tell settings.

`target.mode = check_in` is an opt-in, read-only use of the same one-per-agent routine. Starting, stopping, switching modes and resuming update that routine and preserve its history; repeated requests keep one routine. The existing `managesRoutinesOf` authorization remains the only way to change it.

Its brief directs the agent to inspect changes, reachable recent conversations, its routines and connected apps it may read. The stored-row look includes a failing or auto-paused routine by name, never its prompt. `RoutineBrief.checkIn` is enforced by the Tool Gateway: only reads, tool discovery, `pass` and `hand_off` are accepted; internal changes, goal readings, external writes and sends are refused. A check-in hands off only when the person must decide, answer or do something, irrespective of the goal Fly-by's stored tell preference. Quiet slots still use no model, and no setting widens connector scopes or routine permissions.
