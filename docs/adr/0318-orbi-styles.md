# 0318. Personal Orbi styles

Accepted 2026-12-14. Extends ADR 0280.

Dots is the default on public surfaces and for users without an explicit preference. Space is an alternative on the account screen. The choice is local to each account and browser or mobile installation. Reset the active renderer to Dots on sign-out. There is no organization setting or change to stored agent identities.

Resolve the original appearance before choosing a sprite. Preserve numbered portraits and reserve Kepler for the navigator. Both styles use separate body layers and one expression engine. Dots uses dark eyes anchored to its fabric artwork, including the two lenses of Atlas. Space uses bright eyes on a visor. The full-face stills are used for setting previews and reduced-motion fallbacks. Invalidate active frames when switching styles. Bundled mobile images use the same identities as web images. Public marketing media uses Dots independently of the signed-in viewer.

## Marketplace identities

Each profile has an explicit, permanent portrait number independent of its display name, locale, filter order and selected style. Store it with the agent's JSON appearance on hire. Keep the base Orbi for older clients and motion preferences. A manual body selection clears the portrait. Existing user appearances and the navigator are preserved.

The shared canvas painter combines 31 outlines with 26 asymmetric treatments. Keep the indices stable. Cache the body separately from the live expression layer. Web adds grain and gradient shading while native recorders use the same geometry with solid layers. New entries must have unused IDs within the validated range and a visually distinct rendering.
