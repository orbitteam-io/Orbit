# 0166. A person's star

- Status: Accepted
- Date: 2026-11-10
- Extends: the profile photo (`PUT …/me/avatar`)

## Context

A person shows as a photo or as initials. Many people never send a photo, so a workspace is mostly initials next to
agents that each have a face. The agents are planets with faces in the team's orbit, and a person had no way to have a
face in that sky without a camera.

## Decision

### 1. A person is a star, and the star is a recipe

`packages/ui/src/person/star.js` (plain JavaScript with `star.d.ts`, like the agent engine) draws a person as a smooth
star with a face from a recipe: its light (core, body and rim colors), its shine (halo, flares, rays, corona, rings, a
twin, an eclipse, a nebula, a comet's tail, sparkles or none), eyes, mouth, cheeks, one extra (a crown, glasses,
headphones, a flower…) and a sky in one of the agents' gradients. `STAR_FIELDS` names every field and its values, in
the order of the recipe's code: `encodeStar` writes `2.` and the values between dots, `decodeStar` reads it, falling
back to the default for a value it does not know and ignoring fields a newer code adds. A `1.` code, the first
portraits' recipe, is read as a star of its own: its mood, glasses, cheeks and background carry over and the rest is
drawn from the code, so the same old portrait always gives the same star.

Every shape is a filled path (`paintStar`), so the phone replays the same drawing through its recording canvas into
Skia (`apps/mobile/src/agent/StarPortrait.tsx`) and a star looks the same on every app. Small faces (up to 48 px)
come closer to the star (`starCropFor`).

### 2. The star is the person's photo, with its recipe on the address

No new column and no new field on every payload that carries a person. The builder sends the star as a 512×512 PNG
through the photo's own route with `portrait`, the recipe's code; the server checks its shape (`PORTRAIT_CODE`) and
stores the photo's address with the code after it as a fragment: `/api/app/avatars/{userId}/{file}.png#px=2.sol.…`.
A fragment is never sent in a request, so the file is fetched as before and anything that can only show an image (a
push, an email) shows the star as one. `Avatar` on the web and `PersonAvatar` on the phone read the fragment
(`starOfUrl`) and draw the star themselves, crisp at their size; the builder reads it to open on the star the person
has. Sending a photo, or removing it, replaces the address and with it the recipe.

Someone who never built a star keeps their initials: no star is made up for them.

### 3. The star studio

"Change photo" in the profile opens "Your star" (`AvatarBuilderDialog`, `apps/web/src/components/AvatarBuilder.tsx`)
at once; "Use a photo" in its footer hands over to the photo. The star stands on the left in a round sky crossed by
its orbit, the small sizes riding that orbit as moons, with "Surprise me" under it. On the right every part of the star
is a row of round options (light, shine, eyes, mouth, cheeks, extra, sky), the chosen one's name beside the part's;
each option is the person's own star wearing it, and pointing at one tries it on the large star.

## Consequences

- A star costs one small PNG in the platform bucket, like a photo, and no migration.
- With 12 lights, 12 shines, 10 eyes, 7 mouths, 4 cheeks, 12 extras and the skies, two people rarely share a star.
- A client that rewrites the photo's address without the fragment loses the recipe, not the picture: the builder then
  opens on the plain start.
