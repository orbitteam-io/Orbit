# 0274. Orbit is proprietary

- Status: Superseded by [ADR 0312](0312-agpl-and-commercial-license.md) (2026-12-10). Amended 2026-12-04: contributor agreements are signed in writing, with no bot (addendum), which ADR 0312 keeps
- Date: 2026-12-03
- Supersedes: [ADR 0180](0180-dual-licensing-and-cla.md) (the public AGPL license and the commercial one beside it)
- Revises: [ADR 0002](0002-editions-and-modules.md) §5
- Code: `LICENSE`, `COMMERCIAL.md`, `README.md`, `SELF_HOSTING.md`, `CONTRIBUTING.md`, every `package.json`,
  `Cargo.toml` and podspec `license`, `packages/client/src/lib/about.ts`, the About screens and their words

## Context

Orbit is sold as a hosted service, Orbit Cloud, and to companies that run it on their own servers under a
contract. Cyryx Labs LLC holds the rights to the whole codebase. Under the AGPL anyone could run the same code as
a competing service, and the About screen had to point every user at the source.

## Decision

1. **One license, Cyryx Labs's own.** `LICENSE` reserves every right: using, copying, changing, hosting or
   reselling Orbit needs a written agreement with Cyryx Labs LLC. Orbit Cloud is used under its Terms of Service.
   There is still no license key: the code is the same everywhere, and an agreement says where it may run.
2. **Packages say so.** Every workspace package is `"license": "UNLICENSED"` and private, except the setup CLI,
   which may still be published to npm so a licensee's install can fetch it (published is not licensed);
   the Rust crates point at the repository's `LICENSE` (`license-file`), the desktop bundle says
   `LicenseRef-Orbit` and the phone's native modules `Proprietary`.
3. **The repository stays private.** Access is for the team and for licensees under their agreement.
4. **Third parties keep their licenses.** `THIRD_PARTY_NOTICES.md` and the components' own notices stay as they
   are, and `bun run check:licenses` keeps refusing strong copyleft and source-available dependencies, which
   proprietary code can't take in either.
5. **The About screen** names Orbit and Cyryx Labs LLC, links the terms (`LICENSE_URL`, the Cloud's terms page)
   and drops the "Source code" row. `SOURCE_URL` and `sourceUrl` stay readable for older apps and are no longer
   shown.
6. **Contributions** come only from the team and from people Cyryx Labs invites, under `CLA.md`.

## Consequences

- Self-hosting is offered by agreement, not to everyone. `SELF_HOSTING.md` describes how a licensee runs it.
- Copies that were handed out under the AGPL before this date keep the rights that license gave them.
- ADR 0002 §5's rule (nothing private in the server process) no longer comes from the license. Cloud-only
  behavior still goes behind env vars and modules, because one image serves every deployment.

## Addendum (2026-12-04): the contributor agreement is signed in writing

With the repository private and contributions only from the team and invited people, there is no stream of
outside pull requests for a bot to ask. The CLA workflow is gone, and `CLA.md` (version 2.0) is signed in writing
with Cyryx Labs before a contributor's first pull request merges; it no longer names an open source license among
the terms Cyryx Labs may use. `CONTRIBUTING.md`, `README.md` and the pull request template say the same.
