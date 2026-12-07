import { DELETE_BRANCHES_POINTER, NO_TERMINAL_COMMANDS } from "./messages";
import type { GitPush } from "./pushes";
import { escapeRegExp } from "./secrets";

/** What git says about the repository a push runs in; each read only when a decision needs it. */
export interface RepoFacts {
  /** The branch checked out; null when detached or unknown. */
  current(): Promise<string | null>;
  /** Where a bare push goes (`@{push}`): its remote (null: the default one) and branch; null when git can't tell. */
  pushTarget(): Promise<{ remote: string | null; branch: string | null } | null>;
  /** The remote's default branch: `refs/remotes/<remote>/HEAD`, else the remote's own `HEAD`; null when unknown. */
  defaultBranch(remote: string): Promise<string | null>;
  /** The branches the repository marks protected (`git config orbit.protectedBranch`, `*` matches anything). */
  protectedBranches(): Promise<readonly string[]>;
  /** Every push URL of the remote (or of a URL as git rewrites it) is our git proxy's; false when unknown. */
  viaProxy(remote: string): Promise<boolean>;
}

/** Our git proxy (ADR 0024): `…/api/git/<org>/<connection>/<owner>/<repo>.git`. */
const PROXY_ADDRESS = /^https?:\/\/[^\s?#]*\/api\/git\/[0-9a-f-]{36}\/[0-9a-f-]{36}\//i;

export function isProxyUrl(url: string): boolean {
  return PROXY_ADDRESS.test(url.trim());
}

/** The remote a push goes to: the one it names, else the branch's push remote, else origin. */
export async function pushRemote(push: Pick<GitPush, "remote">, facts: RepoFacts): Promise<string> {
  return push.remote ?? (await facts.pushTarget())?.remote ?? "origin";
}

/**
 * Why a command waits for a person, and what the agent can do instead. `never`: it goes through our git proxy,
 * which refuses it whoever approves, so it never runs from here: `what` is the whole refusal, pointing where to go.
 */
export interface Held {
  what: string;
  instead?: string;
  never?: true;
}

/** What a command needs before it runs here: a person's approval (`message` says how to ask), or never (`never`). */
export interface Hold {
  message: string;
  never: boolean;
}

/** A protected-branch pattern, where `*` stands for anything and every other character for itself. */
function branchPattern(pattern: string): RegExp {
  return new RegExp(`^${pattern.split("*").map(escapeRegExp).join(".*")}$`);
}

const ownBranchHint = (own: readonly string[]) => (own[0] ? ` (${own[0]}…)` : "");

/**
 * Whether one push waits for a person (ADR 0053 §3, amended 2026-10-30): a push to the agent's own branches
 * (`own`, under its `orbit/<handle>/` prefix: nobody else's) or to any other branch but the default and
 * the protected ones is ordinary work; a push to the default or a protected branch, a force push to a branch
 * that isn't its own, deleting a remote branch, `--all`, `--mirror` and `--prune` wait. When git can't tell
 * where a push goes or which branch is the default, it waits too.
 */
export async function heldPush(push: GitPush, facts: RepoFacts, own: readonly string[]): Promise<Held | null> {
  const instead = `Or push to a branch of your own${ownBranchHint(own)} and open a pull request.`;
  const throughProxy = `our git proxy never lets it through. Push to a branch of your own${ownBranchHint(own)} and open a pull request; merging is a separate step. ${NO_TERMINAL_COMMANDS}`;
  // A bare push may learn its remote from the branch's push target below.
  let remote = push.remote;

  /** Waits for a person, unless it goes through our git proxy: that refuses it anyway, so say where to go instead. */
  async function waits(what: string, otherwise: string | undefined, refusal: string): Promise<Held> {
    const proxied = await facts.viaProxy(await pushRemote({ remote }, facts));
    if (proxied) return { what: `${what}: ${refusal}`, never: true };
    return otherwise ? { what, instead: otherwise } : { what };
  }

  if (push.mirror)
    return waits("This is a mirror push: it can overwrite and delete any branch", undefined, throughProxy);
  if (push.every) return waits("This push updates every branch, the default one too", instead, throughProxy);
  if (push.prune) {
    return waits("This push deletes the remote branches that aren't here (--prune)", undefined, throughProxy);
  }

  for (const ref of push.refs) {
    let branch: string | null;
    if (ref.branch === "HEAD") branch = await facts.current();
    else if (ref.branch !== null) branch = ref.branch;
    else {
      const target = await facts.pushTarget();
      branch = target?.branch ?? null;
      remote ??= target?.remote ?? null;
    }
    if (branch === null) return { what: "git can't tell which branch this push goes to", instead };
    if (ref.delete) return waits(`This deletes the remote branch ${branch}`, undefined, DELETE_BRANCHES_POINTER);
    const name = branch;
    if (own.some((prefix) => prefix !== "" && name.startsWith(prefix))) continue;

    const protectedOnes = await facts.protectedBranches();
    if (protectedOnes.some((pattern) => branchPattern(pattern).test(name))) {
      return waits(`This push goes to the protected branch ${name}`, instead, throughProxy);
    }
    const defaultBranch = await facts.defaultBranch(remote ?? "origin");
    if (defaultBranch === null) {
      return { what: "git can't tell this repository's default branch, so this push may go to it", instead };
    }
    if (name === defaultBranch)
      return waits(`This push goes to the default branch ${defaultBranch}`, instead, throughProxy);
    if (ref.force) {
      const withoutForce = "Or push without force, after bringing in what changed there (git pull --rebase).";
      return waits(
        `This is a force push to ${name}, a branch others may share`,
        withoutForce,
        `our git proxy never lets it through. Push without force, after bringing in what changed there (git pull --rebase). ${NO_TERMINAL_COMMANDS}`,
      );
    }
  }
  return null;
}
