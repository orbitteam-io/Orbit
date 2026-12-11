# 0312. Orbit is AGPL-3.0 again, with a commercial license beside it

- Status: Accepted; §1 and §5 superseded by [ADR 0313](0313-source-available-noncommercial-license.md)
- Date: 2026-12-10
- Supersedes: [ADR 0274](0274-proprietary-license.md) (Orbit is proprietary)
- Restores: [ADR 0180](0180-dual-licensing-and-cla.md) §1 (two licenses, one codebase); its §2 to §4 stay as ADR 0274's
  addendum left them (the agreement is signed in writing, with no bot)
- Revises: [ADR 0002](0002-editions-and-modules.md) §5
- Code: `LICENSE`, `NOTICE`, `COMMERCIAL.md`, `CLA.md`, `README.md`, `SELF_HOSTING.md`, `CONTRIBUTING.md`, every
  `package.json`, `Cargo.toml`, podspec and the desktop bundle's `license`, `packages/setup/LICENSE` (MIT),
  `packages/client/src/lib/about.ts`, the About screens and their words, `scripts/check-licenses.ts`,
  `scripts/docs-site.ts`, `SOURCE_REVISION` (`packages/config/src/schema.ts`, `sourceOf` in
  `apps/server/src/version.ts`, `deploy/deploy.sh`)

## Context

ADR 0274 made Orbit proprietary. Cyryx Labs LLC now wants the code under the GNU AGPL, so anyone can run and
change it, while a company that won't publish its changes, sells it under its own brand or builds it into a closed
product can buy a commercial license. Under the AGPL a competitor that runs a changed Orbit as a service must publish
its changes, which a proprietary license gave no reason to.

## Decision

1. **AGPL-3.0-only, with the terms in `NOTICE`.** `LICENSE` is the GNU Affero General Public License version 3. `NOTICE`
   adds, under its section 7, a permission to distribute the phone and desktop apps through app stores and the
   attribution "Based on Orbit by Cyryx Labs LLC" kept in the About screen (7(b)), and says the license grants no
   right to the trademarks (7(e), `TRADEMARKS.md`). The setup CLI (`packages/setup`) is MIT, as before ADR 0274.
2. **A commercial license beside it**, by contract (`COMMERCIAL.md`). The code knows nothing of it: no license key
   or check, and nothing that behaves differently.
3. **Contributions** come in under `CLA.md` (version 2.1), signed in writing with Cyryx Labs. It names the AGPL
   among the terms Cyryx Labs may license them under, and agreements signed under earlier versions carry over.
4. **The source of the running version.** The About screen of every app shows "Source code" again, from the
   server's `sourceUrl` (AGPL-3.0 section 13). A server that knows the commit it was built from
   (`SOURCE_REVISION`, which `deploy/deploy.sh` writes into the image it deploys) links that exact commit,
   `SOURCE_URL/tree/<commit>` on GitHub, GitLab and Codeberg; otherwise `SOURCE_URL` itself. As before ADR 0274,
   Orbit Cloud shows no About screen (`showsAbout`): it runs Cyryx Labs's own code.
5. **Dependencies.** `bun run check:licenses` keeps refusing strong copyleft, source-available, proprietary and
   unknown licenses: the app stores permission and the commercial license can't cover code others license under
   the GPL or AGPL, and GPL-2.0-only can't be combined with AGPL-3.0 at all.
6. **Self-hosting is free.** The guides to running Orbit on one's own servers are public again on the docs site.

## Consequences

- The commercial license can cover only code Cyryx Labs owns or holds under the CLA. ADR 0180 §5 named five
  outside commits held only under the AGPL; until it is on record that they were rewritten or their authors signed,
  the rule of ADR 0002 §5 holds: nothing private runs in the server process, and Cloud-only behavior is public code
  switched on by environment variables or a separate service over the network (the billing service is one).
- Shipped web builds carry source maps again: the source is public.
- Whether the repository itself is public is a separate choice. A private repository still has to give the
  Corresponding Source to everyone a running server or a distributed app reaches.
