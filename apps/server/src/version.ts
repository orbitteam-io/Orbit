import type { Config } from "@cyryx-orbit/config";
import pkg from "../package.json" with { type: "json" };

/** Server version, taken from apps/server/package.json. */
export const version: string = pkg.version;

/** This deploy's version: `APP_VERSION` when the deploy set one, else the package's. */
export const releaseOf = (config: Pick<Config, "APP_VERSION">) => config.APP_VERSION ?? version;

/** Hosts whose repositories open a commit at `/tree/<commit>`. */
const TREE_HOSTS = new Set(["github.com", "gitlab.com", "codeberg.org"]);

/**
 * Where to get this server's own source code (AGPL-3.0 section 13, ADR 0312): the commit it was built from when the
 * deploy says it (`SOURCE_REVISION`) and `SOURCE_URL` is a repository on a host that opens commits at `/tree/`, else
 * `SOURCE_URL` as it is.
 */
export function sourceOf(config: Pick<Config, "SOURCE_URL" | "SOURCE_REVISION">): string {
  const revision = config.SOURCE_REVISION;
  if (!revision) return config.SOURCE_URL;
  const url = new URL(config.SOURCE_URL);
  const path = url.pathname.replace(/\/+$/, "").replace(/\.git$/, "");
  if (!TREE_HOSTS.has(url.hostname) || path.split("/").filter(Boolean).length < 2 || url.search || url.hash) {
    return config.SOURCE_URL;
  }
  return `${url.origin}${path}/tree/${revision}`;
}
