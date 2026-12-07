# Changelog

What changes in each version of Orbit, newest first. Versions follow
[Semantic Versioning](https://semver.org): `MAJOR.MINOR.PATCH`, tagged `vX.Y.Z` on `main`, each with
its page under GitHub Releases that repeats its section here. How a version is cut is in
[CONTRIBUTING.md](CONTRIBUTING.md#commits-versions-and-releases).

## Unreleased

### Added

- Every agent's face is one of seven painted Orbis, chosen by its color, with thirteen expressions
  made from each painting's own eyes, a manner of its own at rest and a serious look at work; the
  phone bundles the pictures and draws them through Skia (ADR 0280).
- Stickers, the small scenes of runs, tools, approvals and search, the engines' portraits, the
  agent app and tab icons and the team photo draw the painted Orbis too.
- The top bar is a live night sky band of six scenes.

### Changed

- A painted Orbi is the painting alone, framed on a smooth night in its color; at work its orbit
  glyph and crew card breathe a light.

### Fixed

- The phone's sticker test draws the engine planet whatever loader another test file left behind.

## Foundation

The first commit, "Orbit: the foundation", holds the whole product as it stood before versions
were tagged: the server, the web, desktop and phone apps, the browser extension, the runner for
agents' computers, the billing hooks and the docs in `docs/`.
