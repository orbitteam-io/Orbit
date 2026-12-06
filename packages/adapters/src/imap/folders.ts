/** Which folder is the inbox, sent mail, drafts and so on, by special-use flag or by name. */

import type { MailFolderRole } from "../mail";

export interface ImapMailbox {
  path: string;
  name: string;
  delimiter: string;
  specialUse?: string;
  flags: string[];
}

const BY_FLAG: Record<string, MailFolderRole> = {
  "\\inbox": "inbox",
  "\\sent": "sent",
  "\\drafts": "drafts",
  "\\trash": "trash",
  "\\junk": "spam",
  "\\archive": "archive",
  "\\all": "all",
};

/** Names in English, Portuguese, German and French, compared without accents or case. */
const BY_NAME: ReadonlyArray<readonly [MailFolderRole, ReadonlySet<string>]> = [
  [
    "sent",
    new Set([
      "sent",
      "sent items",
      "sent messages",
      "sent mail",
      "enviados",
      "enviadas",
      "itens enviados",
      "mensagens enviadas",
      "e-mails enviados",
      "gesendet",
      "envoyes",
    ]),
  ],
  ["drafts", new Set(["drafts", "draft", "rascunhos", "rascunho", "entwurfe", "brouillons"])],
  [
    "trash",
    new Set([
      "trash",
      "deleted",
      "deleted items",
      "deleted messages",
      "bin",
      "lixeira",
      "itens excluidos",
      "excluidos",
      "papierkorb",
      "corbeille",
    ]),
  ],
  ["spam", new Set(["spam", "junk", "junk e-mail", "junk email", "junk mail", "bulk mail", "lixo eletronico", "lixo"])],
  ["archive", new Set(["archive", "archives", "arquivo", "arquivos", "arquivados", "arquivo morto"])],
  ["all", new Set(["all mail", "todos os e-mails"])],
];

/** A name without combining accents, in lower case, trimmed. */
const plainName = (value: string): string => value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const isInbox = (path: string): boolean => path.toUpperCase() === "INBOX";
const flagsOf = (mailbox: Pick<ImapMailbox, "specialUse" | "flags">) => [mailbox.specialUse, ...mailbox.flags];

export function folderRole(
  mailbox: Pick<ImapMailbox, "path" | "name" | "specialUse" | "flags">,
): MailFolderRole | undefined {
  if (isInbox(mailbox.path)) return "inbox";
  for (const flag of flagsOf(mailbox)) {
    const role = flag ? BY_FLAG[flag.toLowerCase()] : undefined;
    if (role) return role;
  }
  const name = plainName(mailbox.name);
  return BY_NAME.find(([, names]) => names.has(name))?.[0];
}

/** Folders that can be opened, with roles; each role goes to one folder, special-use flags first, then names. */
export function foldersWithRoles(
  mailboxes: ImapMailbox[],
): { id: string; name: string; role?: MailFolderRole; bySpecialUse: boolean }[] {
  const rows = mailboxes
    .filter((mailbox) => !mailbox.flags.some((flag) => flag.toLowerCase() === "\\noselect"))
    .map((mailbox) => {
      const inbox = isInbox(mailbox.path);
      const bySpecialUse = inbox || flagsOf(mailbox).some((flag) => (flag ? flag.toLowerCase() in BY_FLAG : false));
      let name = mailbox.path;
      if (inbox) name = "Inbox";
      else if (mailbox.delimiter) name = mailbox.path.split(mailbox.delimiter).join("/");
      return { id: mailbox.path, name, role: folderRole(mailbox), bySpecialUse };
    });
  const given = new Set<MailFolderRole>();
  for (const flagged of [true, false]) {
    for (const row of rows) {
      if (!row.role || row.bySpecialUse !== flagged) continue;
      if (given.has(row.role)) row.role = undefined;
      else given.add(row.role);
    }
  }
  return rows;
}
