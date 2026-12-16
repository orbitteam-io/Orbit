# 0333 · One task system for channel messages and thread replies

Accepted 2026-12-15. Extends ADR 0145 and 0151.

OpenMausBot's team board links work and its source discussion. Orbit already has task assignment, stages, labels, agents, files, activity and dedicated task conversations. Keep those semantics. A second board, scheduler, bot tool family or work indicator in chat would duplicate the existing product.

Expose the existing message-to-issue operation in the channel message menu. A confirmation shows the source, editable title and audience. Leave direct messages out of this shortcut because task administrators can see tasks while they cannot open someone else's DM. Creating a task does not send a chat message or automatically assign an Orbi. Existing task automations still apply.

For new replies, keep the root ID in the issue source and retain the channel association even if currently public. Top-level conversions keep the established scope. The source link opens the specific reply or message. This is a task snapshot. Later edits and deletion of a source message do not rewrite the task. Existing audience controls remain available.

Lock and recheck the source during conversion. Refuse deleted or confidential messages and roots, protected action cards and inaccessible conversations. Concurrent conversions of one message reuse an existing visible task without repeating creation side effects. A task subsequently restricted to fewer readers stays hidden from other callers, who can still turn a readable original into their own task. Ordinary manual task creation is unchanged.
