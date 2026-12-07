import { ValidationError } from "../errors";

/**
 * What an import reads at most. `fileBytes` is the web app parser's own limit for one file, so nothing it would
 * refuse is downloaded.
 */
export const AGENT_IMPORT_LIMITS = { maxFiles: 200, maxBytes: 8 * 1024 * 1024, fileBytes: 4 * 1024 * 1024 };

/** Said for a file past `fileBytes`. */
export const TOO_LARGE = "The file is too large (max 4 MB)";

/**
 * The files a folder link reads, relative to the folder, and in this order when the limits cut: its own Markdown,
 * JSON and YAML (team files, packages, `SOUL.md`, `CLAW.md`, `distribution.yaml`, `COMPANY.md`…), agent definitions
 * (`agents/x.yaml`, `agents/x/AGENTS.md`), skills with their references, OpenClaw's older cron jobs, then memory,
 * newest first. Nothing else.
 */
const KINDS = [
  /^[^/]+\.(md|markdown|json|ya?ml)$/i,
  /^agents\/([^/]+\/)?[^/]+\.(md|markdown|json|ya?ml)$/i,
  /^(\.agents\/)?skills\/([^/]+\/){1,4}[^/]+\.(md|markdown)$/i,
  /^cron\/jobs\.json$/i,
  /^memor(y|ies)\/[^/]+\.md$/i,
];
const TOP_LEVEL = KINDS[0] as RegExp;
const MEMORY = KINDS.length - 1;

/** Where other apps keep keys and sign-ins. Never read, even when the name fits a kind above. */
export const SECRET_FILE =
  /^(\.env.*|auth(-profiles)?\.json|credentials?\..*|secrets?\..*|mcp-(oauth|tokens).*|cursor-session\.json)$/i;

const fileName = (path: string) => path.split("/").pop() ?? path;

/** The name of the file a link points at, when an import reads that kind of file. */
export function linkedFile(path: string) {
  const name = fileName(path);
  if (!TOP_LEVEL.test(name) || SECRET_FILE.test(name)) throw new ValidationError("Link a Markdown, JSON or YAML file");
  return name;
}

/** A file an import may read, relative to the linked folder, with its kind (`KINDS`' index). */
interface Found {
  path: string;
  kind: number;
  size: number;
}

/** First by kind; memory files are named by date, so the newest of them go first. */
const readOrder = (a: Found, b: Found) => a.kind - b.kind || (a.kind === MEMORY ? b.path.localeCompare(a.path) : 0);

/**
 * Which of a folder's files are read (`entries`: the repository's, symbolic links already left out), relative to the
 * folder, and the ones of a listed kind that the limits leave out.
 */
export function pickFiles(entries: { path: string; size: number }[], folder: string) {
  const trimmed = folder.replace(/^\/+|\/+$/g, "");
  const prefix = trimmed ? `${trimmed}/` : "";
  const found: Found[] = [];
  for (const entry of entries) {
    if (!entry.path.startsWith(prefix)) continue;
    const path = entry.path.slice(prefix.length);
    const kind = KINDS.findIndex((pattern) => pattern.test(path));
    if (kind >= 0 && !SECRET_FILE.test(path.split("/").pop() ?? "")) found.push({ path, kind, size: entry.size });
  }
  if (found.length === 0) throw new ValidationError("No Markdown, JSON or YAML files in that folder");
  found.sort(readOrder);

  const chosen: Found[] = [];
  const skipped: string[] = [];
  let total = 0;
  for (const file of found) {
    const fits =
      chosen.length < AGENT_IMPORT_LIMITS.maxFiles &&
      file.size <= AGENT_IMPORT_LIMITS.fileBytes &&
      total + file.size <= AGENT_IMPORT_LIMITS.maxBytes;
    if (fits) {
      chosen.push(file);
      total += file.size;
    } else skipped.push(file.path);
  }
  return { prefix, chosen, skipped };
}
