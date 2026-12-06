/**
 * The IMAP and SMTP mail adapter's parts that need no server (ADR 0038): message ids, search, folder roles, MIME
 * to messages, replies and forwards, errors and polling. They live in `imap/`.
 */

export { decodeEntities, htmlToText } from "./html-text";
export {
  classifyTestError,
  isAuthError,
  isTlsError,
  redact,
  toMailError,
} from "./imap/errors";
export { folderRole, foldersWithRoles, type ImapMailbox } from "./imap/folders";
export {
  DEFAULT_SEARCH_LIMIT,
  encodeMessageId,
  type ImapMessageRef,
  MAX_SEARCH_LIMIT,
  MAX_TEXT_CHARS,
  messageGone,
  parseMessageId,
  pickNewest,
  queryToSearch,
  SNIPPET_CHARS,
  searchLimit,
} from "./imap/ids";
export { type ImapMessageMeta, parseMessage, summaryFromMeta } from "./imap/messages";
export { type PollPlan, planPoll } from "./imap/polling";
export { forwardBody, forwardSubject, replyHeaders, replySubject } from "./imap/replies";
export {
  collapse,
  decodePartText,
  findTextPart,
  listAttachments,
  snippetOf,
  toAddress,
  toAddresses,
} from "./imap/structure";
