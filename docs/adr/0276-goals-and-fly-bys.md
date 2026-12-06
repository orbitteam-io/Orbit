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
3. **Look first, think only when something changed.** Before a slot starts a run, `flybyLook` reads stored rows with no model: people's messages in the agent's channels, others' activity on its tasks, approvals decided for it, and goals never read or read over 20 hours ago, since its last look. Nothing: the slot ends `skipped` with `flyby_quiet` and no AI is used. Its thinking slots of the day reached the cap (default 6, 1 to 24): `flyby_cap`, and what changed waits, since a capped slot isn't a look. A slot run by hand always thinks and counts toward the cap. What the look saw goes on the slot's row (`routine_runs.event`) and into the brief.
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
