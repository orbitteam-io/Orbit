/**
 * What lists a message shows of it: a snippet, its readable words, its voice recording, and what a preview needs to
 * word a server-written body. The pieces live in `./message-preview/*`.
 */

export { type PreviewMeta, previewMeta } from "./message-preview/preview-meta";
export { CHANNEL_PREVIEW_LENGTH, previewMediaKind, readableBody, snippetOf } from "./message-preview/readable";
export { type MessageVoice, voiceOf } from "./message-preview/voice";
