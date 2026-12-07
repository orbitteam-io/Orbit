/**
 * `review_media`: a video or recording on the agent's computer, taken in as a reviewer would, with ffmpeg there:
 * frames across all of it or a stretch, and what is said, transcribed by the server's speech engines in stretches cut
 * at pauses, each with its times. The code is in `media-review/*`.
 */
export { audioFile, extractScript, frameFile, REVIEW_AUDIO_SECONDS, REVIEW_FRAMES_MAX } from "./media-review/extract";
export { type MediaProbe, PROBE_SCRIPT, parseProbe, parseSilences } from "./media-review/probe";
export { frameTimes, isSilent, speechStretches } from "./media-review/timeline";
export { transcriptLines } from "./media-review/transcript";
