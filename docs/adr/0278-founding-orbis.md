# 0278. Founding Orbis: first in line for invites, and a badge members may see

- Status: Accepted (built: data, ordering, the owner's screen and the operator API, the badge and its switch on web and phone)
- Date: 2026-12-05
- Amends: ADR 0078 §5 (the waiting list's next entries go Founding Orbis first)
- Code: columns `users.founding_at`, `founding_by_user_id`, `show_founding_badge` and `waitlist_entries.founding_at`, `founding_by_user_id` (migration 0380); `packages/engine/src/founding-orbis.ts` (`changeFounding`, `carryFounding`, `requireFoundingGranter`, `listFounding`, `foundingCounts`, `setShowFoundingBadge`); `waitlistNext` in `early-access.ts`; `listMembers`' `founding` in `organizations.ts`; routes `apps/server/src/routes/app/founding-orbis.ts` and `GET`/`POST /founding-orbis` in `apps/server/src/operator/access.ts`; `carryFounding` in `auth.ts`; web `FoundingMark` (`packages/ui`), `components/FoundingOrbisCard.tsx`, the switch in `AccountSettings.tsx`; phone `Chip`'s `founding` tone, `MembersPage.tsx`, `ChannelMembers.tsx`, `AccountPage.tsx`; tests `packages/engine/test/founding-orbis.test.ts`, `apps/server/test/founding-orbis.test.ts`

## Context

The people of Orbit's early community are its Founding Orbis. Two things are promised to them: they are first in line for invites when Orbit Cloud opens, and a "Founding Orbis" badge shows on their profile. Nothing more: no plan, price, date or count goes with it.

## Decision

1. **Where it is kept.** On the waiting list's entry, which decides the order of invites, and on the account, which shows the badge. Both say when (`founding_at`) and who (`founding_by_user_id`; null for the operator API). Existing rows are unchanged: the columns are null, and `show_founding_badge` is on.
2. **Who marks.** Only the installation's pinned owner (ADR 0073), on Orbit Cloud too, from Settings › General, and the operator API (ADR 0056). A workspace's owners and admins may not: the badge shows in every workspace the person is in. Nobody marks themselves. Everyone else gets 403 `founding.not_owner`.
3. **By address, many at once.** Up to 5,000 addresses a call, in one transaction, deduplicated in lower case. A grant marks the account and the entry of that address. An address with no entry joins the list confirmed, as an import does (never sent to the email provider's contacts), so it is first in line. A revoke clears both and keeps the entry. Repeating changes nothing. Every workspace an affected account is in gets an audit entry (`founding_orbis.granted`, `.revoked`) naming the account and who did it.
4. **An account made later** carries its entry's mark over once it is committed (`carryFounding`).
5. **Invite order.** `waitlistNext` reads Founding Orbis first, then everyone else, each by when they joined. `founding=only` keeps the Founding Orbis alone, on the operator's `GET /waitlist/next` and `GET /founding-orbis` and on the owner's screen.
6. **The badge.** A star with the words "Founding Orbis" in Orbit's violet, never color alone: a chip on the profile and in the members page, the star with the words as its accessible name in the narrow members column. The server sends `founding: true` on a member only when the person is one and keeps `show_founding_badge` on, their own switch in their account settings.

## Consequences

- The operator's invite batches pick Founding Orbis first without any change on their side.
- Hiding the badge changes only what members see. The person stays first in line.
- Marking needs the installation's owner's account. A server whose owner account is gone marks only through the operator API.
