# 0270. Agent worlds, and a look no other agent of the team wears

- Status: Accepted
- Date: 2026-12-01
- Extends: the agent's look (`agents.appearance`: color, eyes, accessory)
- Code: `packages/ui/src/agent/engine.js` (`AGENT_WORLDS`, `planetKind`, `drawSurface`), `packages/tokens/src/look.ts`,
  `packages/engine/src/appearance.ts` (`freshLook`), `createAgent` in `agents.ts`; web `components/AgentFields.tsx`
  (`WorldChoices`), phone `features/agents/LookPicker.tsx`

## Context

Every agent is a planet with a face, and its planet followed its color: eight colors gave a handful of planets, so a
team of a dozen agents showed the same planet again and again, told apart only by eyes and an accessory.

## Decision

1. **A world is part of the look.** `appearance.world` is one of 22 worlds (`AGENT_WORLDS`): ringed, banded, cratered,
   icy, a gas giant, with a moon, ocean, lava, desert, storm, crystal, two rings, swirls, spotted, cloudy, volcano,
   canyon, a far ring, a comet, an asteroid belt, pearl and nebula. The agent engine draws each one from filled paths
   only, so the phone's recording canvas replays it into Skia and an agent looks the same on every app. An agent with
   no world keeps the planet its color gives (`planetKind`), so nothing already made changes.
2. **A new agent never repeats the team.** When an agent is made without a world, `freshLook` reads the worlds and the
   color and world pairs the workspace's agents wear, then picks a world nobody wears, else a pair nobody wears, seeded
   by the agent's handle. A color, eyes or accessory the person chose are kept.
3. **People pick it.** The look's editors show a World row between the color and the eyes, each world drawn on the
   agent as it looks now: tiles on the web, a pushed list on the phone. Shuffle draws a world too.

## Consequences

- 22 worlds by 8 colors, before eyes and accessories, before the agent's own sky: a team runs out of unworn worlds
  only past 22 agents, and of unworn pairs only past 176.
- No migration: `appearance` is JSON and the server's allow-list takes the new field.
