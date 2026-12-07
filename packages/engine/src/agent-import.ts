/**
 * Bringing agents from another app. The web app parses the files (a team file, a package, an agent workspace); the
 * server only reads them from GitHub for a link, since the browser shouldn't call third parties: GitHub's hosts
 * alone, the outbound guard on every request, no redirects, and `AGENT_IMPORT_LIMITS`. A private repository is read
 * with the workspace's GitHub, whose tokens stay here. The code is in `agent-import/*`.
 */
export { AGENT_IMPORT_LIMITS, SECRET_FILE } from "./agent-import/files";
export { type AgentImportDeps, type ImportedFile, readGithubImport } from "./agent-import/github";
