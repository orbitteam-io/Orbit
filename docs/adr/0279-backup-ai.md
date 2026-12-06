# 0279. Backup AI: an agent's second AI takes over when its own cannot answer

- Status: Accepted (built: data, the run's takeover on both paths, the agent's card on web and phone)
- Date: 2026-12-06
- Amends: ADR 0097 (how a turn ends when the AI is out), ADR 0007 (every call still goes through the Model Gateway)
- Code: columns `agents.backup_model`, `backup_credential_id` (migration 0381); `packages/engine/src/run/backup-ai.ts` (`backupThinker`); the takeover in `executeRunInner` (`executor.ts`: `brainUnavailable` and the turn's outage handler), `Transcript.backupAi`; the ready state with a stand-in in `ai-status.ts`; checks `validateBackupAi` in `agents.ts`; web `pages/agent/BackupAiCard.tsx`, phone `features/agents/BackupAiSection.tsx`; tests `packages/engine/test/backup-ai.test.ts`

## Context

An agent thinks with one AI: a model with a key, or a plan on a computer. When that AI is out (a provider outage past its retries, a plan whose computer is off or whose account is not signed in) the run waits or ends with "no AI", and the person who asked hears nothing useful until it comes back. The pinned right hand already falls back to the workspace's key. Other agents had no way to.

## Decision

1. **What is kept.** Each agent may name a backup model (`backup_model`) and, optionally, the workspace key it goes through (`backup_credential_id`, null for the key of its provider the gateway would pick). Clearing the model clears the key. "Automatic" is not a backup. A key must be the workspace's and of the model's provider. Who may change the agent's model may change its backup.
2. **When it takes over.** Only when the agent's own AI cannot answer: a model turn whose provider failed past its retries, before the run parks for the outage, or a plan that is unavailable for a reason that will not clear by itself in this turn. Never when the computer is only busy, a request is queued, the run must stay on one computer, a mission decides the AI, or the agent's own key is the one left after plans.
3. **What it may not do.** It never thinks in a confidential thread (ADR 0190: one provider reads a thread). It is never the same model as the agent's own. On a model agent its context window is never smaller than the agent's own. It takes over at most once in a run (`Transcript.backupAi`).
4. **How it is told.** The run records a `brainFallback` step with the backup's model, and the reply carries the stand-in line the right hand already uses (`meta.noAi.standIn`), naming the backup and why. Every call goes through the Model Gateway: budget checked first, tokens and cost recorded on the agent.
5. **Where it is set.** The agent's settings, a card beside its brakes on the web and a section in the phone's agent screen, saving at once. The no-AI card's stand-in line leads there.

## Consequences

- An agent with a backup keeps answering through an outage, at the backup's price, and says so on the reply.
- Nothing changes for an agent without one: it waits or ends as before.
- The backup's key is spent like any other model call, within the agent's budget.
