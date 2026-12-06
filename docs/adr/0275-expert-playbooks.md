# 0275. Expert playbooks: every agent is born a complete expert of its field

- Status: Accepted (built: the library, the install on every new agent, the team card's and the templates' choice)
- Date: 2026-12-04
- Amends: ADR 0137 §10 (team templates), ADR 0120 (agents learn on their skills)
- Code: `packages/engine/src/playbooks/*` (`PLAYBOOKS`, `matchPlaybook`, `playbooksFor`, `playbookCatalog`; `install.ts`: `ensurePlaybookSkills`, `givePlaybooks`), `PLAYBOOK_MARK` in `enabledSkills` (`skills.ts`), `createAgent`'s `playbooks` in `agents.ts`, `TeamAgent.playbooks` and `propose_team`'s schema in `team-proposals.ts`, `PLAYBOOKS_OF` in `team-templates.ts`, the team lines of `right-hand-prompt.ts`; tests `packages/engine/test/playbooks.test.ts`

## Context

An agent was as good as the few lines of instructions written when it was made: the right hand wrote them at hire time, and a template agent had one line and, at most, a one-line skill. The models already know the public methods of each field, but nothing made an agent use one, so answers were generic and two agents of one field worked the same way. People want each agent to arrive working the way the best practitioners of its field work, with method, decision rules and a checklist, and a team whose agents bring complementary expertise.

## Decision

1. **A library of playbooks in code.** Each is a full skill in Markdown (up to 40,000 characters) with fixed sections: how the expert thinks, when to use, diagnostic questions, principles, heuristics (rules of thumb with numbers where they exist), frameworks in detail, method, ready templates, a worked example, benchmarks marked as starting points, hard cases, decision rules, a self-review the agent must score 4 of 5 or more on every line before delivering, common mistakes, what to deliver and measures. Fields: marketing, sales, finance, customers, product and engineering, operations, people, personal, and a generalist's for anything else. Written in English (agents answer in the person's language).
2. **Methods, never people.** A playbook carries the methods, frameworks and heuristics that are public knowledge in its field, in Orbit's own words. No practitioner's name, likeness or catchphrase, no branded name of a framework, and no text taken or paraphrased from a book, course or paid material. Nothing in the product, the site or this repository says a person endorses Orbit or that an agent is any person. Ideas and methods aren't protected by copyright (the expression is); names and likenesses are, so they stay out.
3. **Every new agent gets them.** `createAgent` takes `playbooks`: ids (main one first), or `auto`, where the agent's role (weighed most), name and instructions pick the main one by keywords in several languages (`matchPlaybook`), else the generalist's; the main one's `pairs` fill up to three (`playbooksFor`). Every way people and agents create an agent passes one (the app's create route, an agent's card, the team card and templates, a connected AI app's `create_agent`); an import from another app passes none and keeps what it brought.
4. **Skills of the workspace, one per playbook.** `ensurePlaybookSkills` writes a playbook as a team skill the first time an agent there needs it (`metadata.playbook`, audit `skill.created` via `playbook`) and reuses it after, so what agents learn on it (ADR 0120) serves all of them and people see and edit it in Skills. A name already taken by another skill gets `-2`. A copy a person deleted is written again for the next agent; one they edited is kept. Writing them needs no `manage_skills`: they are Orbit's library, given with an agent whoever may create it, not a skill someone wrote.
5. **Marked as its craft.** In the agent's list of skills a playbook's line starts with `PLAYBOOK_MARK` (`enabledSkills`), saying it is its own method to load before any task it covers, so it works by it from its first message. Its instructions stay as written: people turn a playbook off or edit it in Skills.
6. **The team card and templates choose.** `propose_team` takes `playbooks` per agent from the library (an enum, with the catalog in the field's description); the right hand is asked to give each agent a main one of its own field, so two agents of a field bring different expertise. Playbooks don't count toward the card's four skills of the business's own. Every template agent names its playbooks (`PLAYBOOKS_OF`).

## Consequences

- Every agent starts with two or three detailed skills listed in its context; they cost tokens only when loaded.
- A workspace gains up to one skill per playbook its agents use, visible and editable in Skills.
- The library is code: improving a playbook reaches new workspaces at once, and workspaces that already have it keep their copy (which their agents may have improved).

## Alternatives considered

- **Personas named after well-known practitioners.** What people asked for in spirit, but it uses their names and likenesses without consent and can suggest endorsement. Rejected: the method without the person.
- **The method inside the instructions.** Simpler, but long, not shared between agents, and not improved by learning. Rejected for skills.
- **Only the right hand writes skills at hire time.** It already could, and the result was short and uneven. Kept for the business's own skills (voice, rules), not for expertise.

## Addendum of 2026-12-04: agents made before the library

An agent made before the library, or without playbooks, gets them from its Skills tab. "Make expert" gives the
playbooks its role calls for (`playbooksFor`), and "Choose playbooks" picks any of the library, a whole field at once
(at most ten in one go), the role's first. Each is written once as the workspace's team skill (`ensurePlaybookSkills`,
now with its title and line for people) and turned on for the agent, a copy taken away before turned on again. It only
adds: the agent's other skills, what it learned and "Learns on its own" stay as they are, and a playbook leaves the
agent the way any skill does, from its row with Undo. Who edits the agent decides (`editsAgent`), as for its skills.
`agentPlaybooks` and `giveAgentPlaybooks` in `packages/engine/src/playbooks/expert.ts`; routes `GET` and `POST
…/agents/{agentId}/playbooks`; web `pages/agent/ExpertPlaybooks.tsx`.
