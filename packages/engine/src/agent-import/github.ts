import { ValidationError } from "../errors";
import { can, requirePermission } from "../organizations";
import {
  encodePath,
  fetchGithub,
  GithubMissingError,
  type GithubReadDeps,
  hiddenRepository,
  parseGithubUrl,
} from "../skills";
import { inflateZipEntry } from "../zip";
import { AGENT_IMPORT_LIMITS, linkedFile, pickFiles, TOO_LARGE } from "./files";

/** `github`: the workspace's GitHub (its connection, the GitHub App), for a private repository. */
export type AgentImportDeps = GithubReadDeps;

export interface ImportedFile {
  /** Relative to the linked folder, or the file's own name. */
  path: string;
  text: string;
}

type Target = ReturnType<typeof parseGithubUrl>;
type Imported = { files: ImportedFile[]; skipped?: string[] };

/** GitHub asked at most this many files at a time. */
const AT_ONCE = 8;
const LIST_TOO_LARGE = "The repository is too large to list. Link a file instead.";

interface TreeEntry {
  path: string;
  type: string;
  mode: string;
  size?: number;
}

const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const withSkipped = (files: ImportedFile[], skipped: string[]): Imported =>
  skipped.length > 0 ? { files, skipped } : { files };

/** The link read as anyone reads github.com: raw files, and one recursive tree request for a folder. */
async function readPublic(deps: AgentImportDeps, target: Target): Promise<Imported> {
  const read = async (path: string) => {
    const raw = `https://raw.githubusercontent.com/${target.owner}/${target.repo}/${encodePath(target.ref)}/${encodePath(path)}`;
    return decode(
      await fetchGithub(deps, raw, "text/plain", { maxBytes: AGENT_IMPORT_LIMITS.fileBytes, tooLarge: TOO_LARGE }),
    );
  };
  if (target.kind === "file") return { files: [{ path: linkedFile(target.path), text: await read(target.path) }] };

  const trees = `https://api.github.com/repos/${target.owner}/${target.repo}/git/trees/${encodeURIComponent(target.ref)}?recursive=1`;
  const listed = await fetchGithub(deps, trees, "application/vnd.github+json", {
    maxBytes: 8 * 1024 * 1024,
    tooLarge: LIST_TOO_LARGE,
  });
  const listing = JSON.parse(decode(listed)) as { tree?: TreeEntry[]; truncated?: boolean };
  if (!Array.isArray(listing.tree)) throw new ValidationError("That URL is not a folder");
  if (listing.truncated) throw new ValidationError(LIST_TOO_LARGE);
  // A symbolic link (mode 120000) could point anywhere in the repository.
  const blobs = listing.tree.filter((entry) => entry.type === "blob" && entry.mode !== "120000");
  const sized = blobs.map((entry) => ({ path: entry.path, size: entry.size ?? 0 }));
  const { prefix, chosen, skipped } = pickFiles(sized, target.path);
  const files: ImportedFile[] = [];
  for (let i = 0; i < chosen.length; i += AT_ONCE) {
    const batch = chosen.slice(i, i + AT_ONCE);
    const texts = await Promise.all(batch.map((file) => read(prefix + file.path)));
    batch.forEach((file, j) => {
      files.push({ path: file.path, text: texts[j] ?? "" });
    });
  }
  return withSkipped(files, skipped);
}

/**
 * The same files out of a private repository's archive, downloaded once with one of the workspace's tokens. Null when
 * github.com shows the repository, so what the link names in it is missing.
 */
async function readHidden(deps: AgentImportDeps, orgId: string, target: Target): Promise<Imported | null> {
  const repository = await hiddenRepository(deps, orgId, target);
  if (!repository) return null;
  const text = (path: string) => {
    const entry = repository.files.get(path);
    if (!entry) throw new ValidationError(`${path} isn't in that repository`);
    if (entry.size > AGENT_IMPORT_LIMITS.fileBytes) throw new ValidationError(TOO_LARGE);
    return decode(inflateZipEntry(repository.zip, entry));
  };
  if (target.kind === "file") return { files: [{ path: linkedFile(target.path), text: text(target.path) }] };
  const sized = [...repository.files].map(([path, entry]) => ({ path, size: entry.size }));
  const { prefix, chosen, skipped } = pickFiles(sized, target.path);
  return withSkipped(
    chosen.map((file) => ({ path: file.path, text: text(prefix + file.path) })),
    skipped,
  );
}

/**
 * The text files behind a GitHub link: one file (`/blob/…` or raw), or the listed kinds of files under a folder
 * (`/tree/…` or the repository), with `skipped` for those the limits leave out. It never runs or stores anything.
 *
 * A repository github.com hides is read with the workspace's GitHub (the GitHub App's token for it, else the
 * connection's), and only for someone who may edit any agent (`manage_agents`, as for a skill from a private
 * repository). Otherwise, or when no token reads it, `github.repo_missing`.
 */
export async function readGithubImport(
  deps: AgentImportDeps,
  actorId: string,
  orgId: string,
  url: string,
): Promise<Imported> {
  const membership = await requirePermission(deps.db, actorId, orgId, "create_agents");
  let target: Target;
  try {
    target = parseGithubUrl(url);
  } catch (err) {
    throw err instanceof ValidationError ? err : new ValidationError("Unrecognized GitHub URL");
  }
  if (target.kind === "file") linkedFile(target.path);
  try {
    return await readPublic(deps, target);
  } catch (missing) {
    if (!(missing instanceof GithubMissingError)) throw missing;
    const through = can(membership, "manage_agents") ? deps : { ...deps, github: undefined };
    const hidden = await readHidden(through, orgId, target);
    if (!hidden) throw missing;
    return hidden;
  }
}
