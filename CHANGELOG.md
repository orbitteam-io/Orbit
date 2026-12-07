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
- A person's reply starts on the computer they chose, and short waits read as thinking.
- An answering workspace: Orbis react, empty screens invite the first step, and a first visit gets
  its arrival (ADR 0280).
- Kepler is born with a decision rules extractor.
- A plan signed in on the cloud computer takes its owner's agents there.
- X posts always go through the person's own browser while it is connected.
- The person's own computer goes first, and nobody waits in line for room.

### Changed

- A painted Orbi is the painting alone, framed on a smooth night in its color; at work its orbit
  glyph and crew card breathe a light.

### Fixed

- ChatGPT and Claude sign-ins say what each wait is, where it usually sticks, where the code is
  and, after a crash on the processor, where to go instead; ChatGPT's code switch stays as the
  first step of the team's sign-in until the browser signs in.
- The phone's sticker test draws the engine planet whatever loader another test file left behind.

## Foundation

The first commit, "Orbit: the foundation", holds the whole product as it stood before versions
were tagged: the server, the web, desktop and phone apps, the browser extension, the runner for
agents' computers, the billing hooks and the docs in `docs/`.
