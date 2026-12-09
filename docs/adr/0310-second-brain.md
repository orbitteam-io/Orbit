# 0310. The Second Brain: what a person keeps, organized on its own

- Status: Accepted (built: engine, routes, web, phone, browser extension); amended by the addendum of 2026-12-09 below
- Date: 2026-12-09
- Amends: ADR 0120 (memory learns on a plan: the Second Brain's organizing, answers and briefs use the same `memoryComplete`), ADR 0277 (the browser extension keeps a page), ADR 0213 (the phone's share sheet keeps words and links)
- Code: schema `packages/db/src/schema/brain.ts` (`brain_notes`, `brain_topics`, `brain_note_topics`, `brain_briefs`, `brain_imports`; migration 0400); engine `packages/engine/src/brain/*` (`notes.ts`, `organize.ts`, `ask.ts`, `briefs.ts`, `imports.ts`, `capture.ts`), job `brain.organize`; routes `apps/server/src/routes/app/brain.ts`; client `packages/client/src/brain/*`; the Handbook side `packages/engine/src/brain/handbook.ts`; web `apps/web/src/components/wiki/HandbookBrain.tsx` (in `pages/WikiPage.tsx`, `?view=ask|notes`); phone `apps/mobile/src/features/brain/BrainScreen.tsx` (route `wiki-brain`), the share sheet's target in `features/share/ShareScreen.tsx`; extension frames `keep`/`kept` in `apps/extension/src/protocol.ts` and `packages/engine/src/chrome/protocol.ts`; tests `packages/engine/test/brain.test.ts`, `apps/server/test/brain.test.ts`, `apps/web/test/brain.test.tsx`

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
- Agents do not read personal notes. What the team should know reaches them as Handbook pages (addendum of 2026-12-09).

## Addendum of 2026-12-09: the Handbook is the second brain

The agents already read the Handbook (the wiki) on every run, so a second store beside it would split what the team knows in two and leave the agents blind to half of it. The Second Brain moves into the Handbook; one place, which people and agents read alike.

1. **A team note is a Handbook page.** A note kept for the team becomes a page in the Handbook's `Inbox` folder once it is organized (`publishNote` in `packages/engine/src/brain/handbook.ts`), written as the person who kept it, with its topics as tags and the message it came from as its source; the note itself is then deleted. The page follows every Handbook rule: its audience, history, trash and the agents' retrieval, with no new search kind. Keeping a note for the team needs the `edit_wiki` key (`brain.handbook_writer`).
2. **A personal note stays a note.** Only its owner sees it, in "My notes" in the Handbook, and no agent reads it. Its owner makes it a page with "Make it a Handbook page" (`makePage`, `POST …/brain/notes/{noteId}/page`). There is no longer a way to move a note to the team scope and back.
3. **Ask reads the Handbook first.** An answer reads up to six Handbook pages the person may see (`searchWiki`), numbered first, then their notes; each cite opens its page or note.
4. **The brief names the Handbook's changes.** Beside what the person kept, it lists the pages edited in the period (up to eight), each a link.
5. **Imports land in the Handbook.** Notion and Google Docs are sources of the Handbook's own import (`WIKI_IMPORT_SOURCES`); a team import becomes pages in a folder named for its source, tagged with its topics, and deleting it sends them to the Handbook's trash (`deleteWikiPages` by `importId`).
6. **Where it shows.** On the Handbook's home: keep a note and the brief. In its side column: Ask and My notes (`?view=ask|notes` on `/org/$orgId/wiki`; web `apps/web/src/components/wiki/HandbookBrain.tsx`). On the phone: two rows on the Handbook's home open `wiki-brain`; the share sheet keeps words and links in My notes; the browser extension saves a page to My notes. The Handbook's graph is the map; the separate Brain page, its sidebar tool and the message menu's "Save to Brain" are gone (the menu's "Save to the Handbook" stays).

