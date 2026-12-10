# 0313. Orbit's source is public under the PolyForm Noncommercial license, with a commercial license beside it

- Status: Accepted
- Date: 2026-12-10
- Supersedes: [ADR 0312](0312-agpl-and-commercial-license.md) §1 and §5 (the AGPL and its terms); its §2, §3, §4 and §6
  stay, read with this license
- Revises: [ADR 0002](0002-editions-and-modules.md) §5
- Code: `LICENSE`, `NOTICE`, `COMMERCIAL.md`, `CLA.md`, `README.md`, `SELF_HOSTING.md`, `CONTRIBUTING.md`, every
  `package.json`, `Cargo.toml`, podspec and the desktop bundle's `license`, `packages/client/src/lib/about.ts`, the
  About screens and their words, `scripts/docs-site.ts`

## Context

The repository becomes public so people can read Orbit, try it and trust what it does with their data. ADR 0312
put it under the GNU AGPL, which also lets any company run Orbit for its own work, or a competitor sell it as a
service, without paying, as long as it publishes its changes. Cyryx Labs LLC wants the code open to read and the
business use paid: the same model as other source-available products in this space.

## Decision

1. **PolyForm Noncommercial 1.0.0.** `LICENSE` is the PolyForm Noncommercial License 1.0.0 (SPDX
   `PolyForm-Noncommercial-1.0.0`) with its Required Notice line, "Copyright © 2026 Cyryx Labs LLC
   (https://orbitteam.io)". It allows personal use, study, research, hobby projects and use by the noncommercial
   organizations it lists, changes for those uses, and sharing copies that carry the license and the notice. Every
   package, crate, podspec and the desktop bundle says that license; the setup CLI (`packages/setup`) stays MIT.
2. **`NOTICE`** says it in plain words, keeps "Orbit by Cyryx Labs LLC" in every copy's About screen as the place
   its users find the Required Notice, and says the license grants no right to the trademarks (`TRADEMARKS.md`).
   The AGPL's app stores permission is gone: the license itself sets no rule on stores.
3. **The commercial license** (`COMMERCIAL.md`) covers every other use: running Orbit in or for a company,
   installing it for clients, offering it as a service or inside another product, selling it. Orbit Cloud's
   workspaces have it. The code knows nothing of it: no key, no check, nothing that behaves differently.
4. **The About screens** name the license and link its text; "Source code" stays, built from `SOURCE_URL` and
   `SOURCE_REVISION` as ADR 0312 §4 set it, now to show which code a server runs, no longer as a duty of section 13.
5. **Dependencies.** `bun run check:licenses` keeps its rules: no strong copyleft, source-available, proprietary or
   unknown license among the dependencies, since the commercial license can't cover code others license that way.

## Consequences

- Orbit is no longer open source in the OSI sense; the README and the apps say "source available".
- The license on code that came in only under the AGPL can't change without its authors: ADR 0180 §5 named five
  outside commits. Until it is on record that they were rewritten or their authors signed `CLA.md`, those lines stay
  under the AGPL, and the rule of ADR 0002 §5 holds: nothing private runs in the server process.
- Copies already given out under the AGPL keep it; this license applies from this commit on.
- Self-hosting stays possible and documented, for the uses the license allows or with a commercial license.
