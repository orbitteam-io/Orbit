# 0273. Replies read aloud: Listen on an agent's reply, from a voice of one's own

- Status: Accepted (built: the adapter, the route, Listen on the web and the phone, the `read-aloud` profile)
- Date: 2026-12-02
- Amends: ADR 0100 (voice messages: speech to text; this is the other way)
- Code: `packages/adapters/src/read-aloud.ts` (`createReadAloudVoice`, `KOKORO_VOICES`), `packages/engine/src/read-aloud.ts` (`speakable`, `readAloudText`, `readAloud`), `apps/server/src/routes/app/read-aloud.ts`, `auth-config`'s `readAloud` in `routes/app/account.ts`, `packages/client/src/lib/read-aloud.ts`, `apps/web/src/lib/read-aloud.ts` and `components/MessageMore.tsx`, `apps/mobile/src/features/voice/read-aloud.ts` and `features/chat/sheets.tsx`, `docker-compose.yml` (`read-aloud`)

## Context

People send voice and agents read it (ADR 0100). The other way was missing: a person on the move, or one who would rather hear than read, had no way to listen to an agent's reply. Paid voices charge by the character, and a free and good voice was asked for. Kokoro (82M parameters, Apache-2.0) runs on a CPU, sounds natural, and Kokoro-FastAPI serves it in the OpenAI format.

## Decision

1. **One adapter, the OpenAI format.** `READ_ALOUD_URL` (+ `READ_ALOUD_MODEL`, `READ_ALOUD_API_KEY`) names a server that answers `POST <base>/audio/speech`. Off when unset. With Kokoro (the default model) a voice is picked per language from `KOKORO_VOICES` and its letter sent as `lang_code`; any other model gets OpenAI's `alloy`, which speaks every language.
2. **What is read is what the reader sees.** `GET …/messages/{id}/audio?language=` reads only an agent's message, to someone who reads that conversation (`requireChannelAccess`), sealed words as `unsealed` shows them, through `readableBody`, then `speakable`: code blocks, links' addresses and Markdown's marks are dropped, a table read row by row, at most 4000 characters. A person's message is refused (their voice is their own). Answered as MP3 with `no-store`, 20 a minute per person.
3. **Nothing is kept.** Each Listen asks the voice again. No table, no file, no job.
4. **The apps offer it only where it works.** `auth-config` lists the app languages the voice speaks (`readAloud`). Listen shows in an agent's reply menu when the app's language, or one of its base language, is listed (`readAloudLanguage`). On the phone it plays on the app's one player, with the system's controls, as a voice message does.
5. **Free by default on a server of one's own.** The `read-aloud` compose profile runs Kokoro-FastAPI (pinned by digest) on the speech service's internal network, so the words never leave the machine.

## Consequences

- No cost per minute with Kokoro, at about 2 CPUs and 2 GB while it speaks.
- Kokoro speaks 8 of the app's languages (English, Portuguese, Spanish, French, Italian, Japanese, Chinese, Hindi), so Listen doesn't show in German, Korean and the rest unless a provider that speaks them is set.
- A reply longer than 4000 characters is read to there.

## Alternatives considered

- **Speech in the browser (Web Speech API).** Free, but the voice differs on every device, is robotic on many, and is missing on some phones. Rejected as the default, kept as a possible fallback.
- **Store the audio per message.** Faster for a second Listen, but storage and deletion for something rarely played twice. Rejected.
