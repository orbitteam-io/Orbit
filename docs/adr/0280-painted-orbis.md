# 0280. Painted Orbis

- Status: Accepted (built: web, desktop through the web, phone)
- Date: 2026-12-07
- Amends: ADR 0228 (the live loop draws a painted Orbi in the drawn planet's place)
- Code: `packages/ui/src/agent/painted.ts` (`ORBI_META`, `orbiOf`, `eyeLids`, `drawPainted`, `setPaintedLoader`), its use in `packages/ui/src/agent/live.ts` (`drawLive`, `drawFramed`); pictures in `apps/web/public/orbis/` (served at `/orbis/`) and `apps/mobile/assets/orbis/`; the phone's loader `apps/mobile/src/agent/painted-images.ts`, its recorder and replay (`recorder.ts`: `drawImage` with its nine-argument form, `rect`, `arc`, `Look`; `skia-ctx.ts`: `filterMatrix`); tests `packages/ui/test/painted-orbis.test.ts`, `apps/mobile/test/recorder.test.ts`

## Context

The agents' characters, the Orbis, now have a painted look: a textured sphere with a glowing ring and a black glass face with large detailed eyes. The drawn planet the engine paints from shapes cannot reach that look at any size, and the owner asked that every Orbi in the product carry it, alive, with its reactions, in both themes, without changing how any screen works.

## Decision

1. **Seven paintings, one per color.** Each painting is a body and two eye pictures, with where its sphere and eyes sit (`ORBI_META`: x, width and the sphere's radius as fractions of the painting's width, y and height of its height). An agent's color picks one (`orbiOf`): teal Kepler, sky Argo, violet Vega, green Lyra, indigo Orion, rose Nova, graphite Cosmo; amber is Nova turned to gold by a hue filter; a custom color goes to the nearest hue and an unsaturated one to Cosmo. Agents may share a painting.
2. **Drawn by the same live loop.** `drawPainted` takes the place of the drawn planet in the loop's square: the sphere fills the body's circle, the pose's squash and stretch apply, the eyes blink, turn, look, squint, wink, widen, roll (dizzy) and tilt (angry) from the pose (`eyeLids`), star eyes sparkle and love sends hearts up. Accessories, sleep and the working satellite are drawn as before, the satellite on the ring's ellipse. The drawn halo stays off once a painting is in, since the painting carries its own glow; the orbit glyph keeps only its riding light.
3. **Friendly at rest, serious at work, every reaction in the same digital eyes, each Orbi in its own way.** Nothing is drawn over a painting's face: every expression is the painting's own eye. Each eye has a sheet of faces (`*-eyeN-faces.webp`, cells in `EYE_FACES` order) made from its own pixels by carrying the light of its iris ring along a new line: a glad arch, a closed curve, a heart, a star, a spiral, a wider ring with a small pupil, a lid of light tilted for angry or sad, a squeeze, a level lid for work and a glance to either side (the ring stays, what is inside it slides). Like a painted character's eye sprites, a state is a swap of pictures, never two eyes blended. The paintings carry no brows: a fixed brow over every face read as cross, so they were lifted off and the glass behind them filled in. `eyeLids` picks each eye's cell for the pose (happy, love, star-struck, dizzy, surprised, angry, sad, strain, sleeping, closed, wink); until a sheet is in, lids, a squint and a curved lower edge say it with the open eyes. At rest an Orbi looks content (the lower edge of each eye rises a little); thinking or writing, it is serious, with the level lid. A 👎 shows surprise, then sad eyes for a moment. Each Orbi makes its own faces at rest, at its own rhythm, and looks round as far as its nature (`ORBI_WAYS`, `restPose`): Kepler curious, Argo cheerful, Vega dreamy, Lyra warm, Orion calm, Nova playful and bouncy, Cosmo easygoing. Drawn smiles, arcs and blush over the paintings were tried and dropped: they did not read as part of the Orbi.
4. **The planet stays as the fallback.** Until a painting's three pictures are in, where there is no image (tests, a worker) or if one fails, the engine's drawn planet is drawn. Nothing else about an agent's look (eyes, world, accessory, framed tile) is removed.
5. **Sizes.** The web keeps a small set (256 px wide) for avatars and a large set for faces past 200 device pixels. The phone bundles the small set and decodes it once with Skia through a loader (`setPaintedLoader`); its recorder learns pictures, rectangles, arcs, opacity, glow and the hue filter, which its replay turns into Skia paints and a color matrix.

## Consequences

- Every agent face in the web, desktop and phone apps shows its painted Orbi, about 220 KB of pictures for the small set.
- A workspace with more than seven agents shows some paintings more than once, told apart by name and color.
- No screen changes its layout: only the faces drawn in it change.
