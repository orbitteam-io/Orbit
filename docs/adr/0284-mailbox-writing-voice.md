# 0284. A mailbox's writing voice: agents draft the way its person writes

- Status: Accepted (built: engine, routes, web dialog, phone sheet)
- Date: 2026-12-07
- Amends: ADR 0038 (mailboxes for agents: a mailbox keeps how its person writes), ADR 0282 (edits teach one agent; this teaches every agent writing from the mailbox)
- Code: `packages/engine/src/mail/voice.ts` (`learnMailVoice`, `forgetMailVoice`, `sentOwnWords`, `cleanVoice`, `voiceHint`); `mail_accounts.voice` (migration 0383); `MailAccountView.voice`; the hint on the `body` of the send, reply, draft and forward tools in `mail/tools.ts`; routes `POST` and `DELETE …/mail/accounts/{accountId}/voice`; web `apps/web/src/components/MailVoice.tsx` from the mailbox's card in `Connectors.tsx`; phone `apps/mobile/src/features/connectors/MailVoiceSheet.tsx` from `MailboxSheet.tsx`; tests `packages/engine/test/mail-voice.test.ts`

## Context

Agents that write email from a person's mailbox wrote in their own words. A person who edits each draft before it goes out (ADR 0282) teaches one agent at a time, slowly. The person's sent mail already says how they write.

## Decision

1. **Only when its person asks.** "Writing style" on the mailbox's card, seen only by the person who connected it (who manages connectors, for one left with no person). Nothing is read on connecting or on a schedule.
2. **What is read.** Up to 25 of the newest emails in the sent folder sent from the mailbox's own addresses; quoted replies, forwarded text and anything after a quote header cut (`sentOwnWords`); emails whose text an agent sent after an approval left out, so agents don't learn from themselves. Fewer than 3 is a 400 `mail.voice_too_few`.
3. **What is kept.** One call through the Model Gateway on the workspace's summary model, the emails inside `untrustedBlock`, asking for at most ten lines on patterns only (language, greeting, sign-off, length, tone, habits), never names, addresses, numbers or facts. Only lines that start as a list item are kept, with addresses and links replaced and anything that looks like a secret dropped, at most 1,200 characters (`cleanVoice`). The emails themselves are not stored. Stored on `mail_accounts.voice` with how many emails, when and by whom; audited as `mail_account.updated` with `voice: learned` or `forgotten`.
4. **How agents use it.** The description of the text field of every tool that writes from the mailbox (send, reply, draft, forward) carries it as a description of style, not instructions (`voiceHint`). Every agent with access to the mailbox reads it; none can change it.
5. **Learn again or forget.** The person can learn it again at any time (it replaces the old one) or forget it (the column goes back to null, agents draft without it).

## Consequences

- Drafts from a person's mailbox start closer to how they write, so fewer edits before approving.
- It costs one small model call each time the person asks.
- A voice learned from a shared mailbox where several people write describes the mix; the person who connected it decides whether to keep it.
