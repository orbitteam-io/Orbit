# 0310. The Second Brain: what a person keeps, organized on its own

- Status: Accepted (built: engine, routes, web, phone, browser extension)
- Date: 2026-12-09
- Amends: ADR 0120 (memory learns on a plan: the Second Brain's organizing, answers and briefs use the same `memoryComplete`), ADR 0277 (the browser extension keeps a page), ADR 0213 (the phone's share sheet keeps words and links)
- Code: schema `packages/db/src/schema/brain.ts` (`brain_notes`, `brain_topics`, `brain_note_topics`, `brain_briefs`, `brain_imports`; migration 0400); engine `packages/engine/src/brain/*` (`notes.ts`, `organize.ts`, `ask.ts`, `briefs.ts`, `imports.ts`, `capture.ts`), job `brain.organize`; routes `apps/server/src/routes/app/brain.ts`; client `packages/client/src/brain/*`; web `apps/web/src/pages/BrainPage.tsx` (route `/org/$orgId/brain`), "Save to Brain" in `components/MessageMore.tsx`; phone `apps/mobile/src/features/brain/BrainScreen.tsx`, the share sheet's target in `features/share/ShareScreen.tsx`; extension frames `keep`/`kept` in `apps/extension/src/protocol.ts` and `packages/engine/src/chrome/protocol.ts`; tests `packages/engine/test/brain.test.ts`, `apps/server/test/brain.test.ts`, `apps/web/test/brain.test.tsx`

## Context

People keep things in many places: a message worth remembering, a page read in the browser, a thought on the phone, years of notes in another app. Orbit's agents had a memory of their own, but a person had nowhere to keep their own things and ask about them later. A place that only stores is a drawer; the value is in finding and connecting.

## Decision

1. **Capture from anywhere.** A note is words, a link, a message of a conversation (its words and who said it where; a voice message's transcript), a page from the browser extension, words and links shared from the phone, or a file imported. Each note is `personal` (its owner's alone) or `team` (every member reads it; its owner, or who may review memory, edits it). A confidential or sealed message is never kept (`brain.confidential`).
2. **Organized on its own.** A note's own `#tags` and `[[links]]` become topics at once. Then the `brain.organize` job asks the AI, through `memoryComplete` (a keyed summary model, else a Claude or ChatGPT plan sign-in, ADR 0120 addendum of 2026-12-09), for a short title (only where the person typed none), a one-line summary and up to five topics, each a topic, a person or a project. A link with no words fetches its public page first (`fetchPublicDocument`). With no AI the note keeps its own tags and is marked plain; a busy plan is tried again later.
3. **Topics per scope.** A personal note's topics are its owner's; a team note's are the team's, so no one learns another person's topics from a shared list. Moving a note between scopes organizes it again.
4. **Ask with sources.** A question finds the notes that match by words and by topic names (up to ten), and the AI answers only from them, citing each `[n]`. With no AI or a busy plan the matching notes still come back, with the reason. A question is at most 1,000 characters.
5. **The brief.** Once a day and once a week, per person and in their language: what was kept in the period, and two (day) or four (week) older notes brought back, never one brought back in the last 30 days. Kept for the period, written again on request. With no AI it lists the notes plainly.
6. **The map.** Topics, people and projects as stars sized by their notes, linked by the notes they share (the 120 largest, the wiki graph's layout). Choosing a star shows its notes. Twinkling only without reduced motion.
7. **Imports.** Notion (its Markdown export, page ids cut from the names), Obsidian (a vault's folder or zip, its own folders skipped, front matter tags kept), Google Docs (Word or HTML, or a Takeout zip) and plain files: one note a file, its folder a topic. At most 2,000 notes and 120 MB at once. Only the newest 30 go to the AI, so an import never spends a plan; the rest keep the topics they came with. An import is deleted with its notes by its owner.
8. **Where it shows.** "Brain" in the sidebar's More (anyone moves it into sight), a page with Notes, Ask, Map and Import; "Save to Brain" on every message's menu; Keep in the browser extension's panel; a row in the phone's You and a target in its share sheet.

## Consequences

- A person's own knowledge becomes something they and their team can ask, with the sources shown.
- Organizing costs one small model call per note, on the same budget and plan reserve as agents' memory; imports cap that cost.
- Agents do not read the Second Brain yet. Giving them a read tool needs its own decision on confidential threads and run policy.
