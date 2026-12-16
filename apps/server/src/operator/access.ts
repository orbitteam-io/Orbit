import {
  announceFounding,
  changeFounding,
  EARLY_ACCESS_STATES,
  type EarlyAccessInvitation,
  FOUNDING_MAX,
  foundingCounts,
  importWaitlist,
  listEarlyAccess,
  listFounding,
  SIGNUP_MODES,
  setSignupMode,
  signupMode,
  WAITLIST_IMPORT_MAX,
  WAITLIST_LOCALES,
  waitlistCounts,
  waitlistNext,
} from "@cyryx-orbit/engine";
import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import { publicCloudSignup } from "../auth";
import { apiError, errorResponse } from "../http/errors";
import { body, iso, json } from "../routes/app/context";
import type { OperatorDeps } from "./app";

const tags = ["Operator"];
const errors = {
  400: errorResponse("Invalid request"),
  401: errorResponse("Missing or wrong token"),
};

const Locale = z.enum(WAITLIST_LOCALES).openapi("OperatorLocale", { description: "The language of the email." });
const Count = z.number().int().min(0);

const Signup = z
  .object({
    mode: z.enum(SIGNUP_MODES).openapi({
      description:
        "`invite`: only people with an invitation sign up to a workspace. `open`: anyone. Always `invite` while this server is its agents' computer (`HOST_COMPUTER_TOKEN`).",
    }),
    forcedOpen: z
      .boolean()
      .openapi({ description: "Orbit Cloud or `ALLOW_SIGNUP=true`: sign-up is open whatever `mode` says." }),
    changedAt: z.string().nullable().openapi({ description: "When `mode` last changed; null: never." }),
    emails: z.boolean().openapi({ description: "This server sends email, so invitations can go out." }),
  })
  .openapi("OperatorSignup");

const Waitlist = z
  .object({
    unconfirmed: Count.openapi({ description: "Entries that never confirmed their address." }),
    confirmed: Count,
    waiting: Count.openapi({
      description: "Confirmed, with no invitation (in any state). Some may have an account: inviting one allows it.",
    }),
    invited: Count.openapi({ description: "Confirmed, with an invitation." }),
    signedUp: Count.openapi({ description: "Confirmed, whose invitation made an account or allowed the one it had." }),
    workspaceCreated: Count.openapi({ description: "Confirmed, whose account made a workspace." }),
  })
  .openapi("OperatorWaitlist");

const State = z.enum(EARLY_ACCESS_STATES).openapi("OperatorInvitationState", {
  description:
    "The first that holds: `revoked`, `workspace_created` (its account made a workspace), `signed_up` (its account exists: made with the link, or allowed), `expired` (the link no longer signs anyone up), else `sent`.",
});

const Invitation = z
  .object({
    id: z.uuid(),
    email: z.string(),
    locale: Locale,
    state: State,
    createdAt: z.string(),
    sentAt: z.string().openapi({ description: "The latest send." }),
    sends: z.number().int().min(1),
    expiresAt: z.string().openapi({ description: "Historical expiration date." }),
    revokedAt: z.string().nullable(),
    usedAt: z
      .string()
      .nullable()
      .openapi({ description: "When an account was made with it, or the address's account was allowed." }),
    userId: z.string().nullable().openapi({ description: "That account; null once it is deleted." }),
    workspaceCreatedAt: z.string().nullable().openapi({ description: "When its account made its first workspace." }),
    workspaceId: z.uuid().nullable().openapi({ description: "That workspace; null once it is deleted." }),
    invitedByUserId: z.string().nullable().openapi({
      description: "The person who sent it from the app; null: sent through this API, or that account is deleted.",
    }),
  })
  .openapi("OperatorInvitation");

const invitationJson = (i: EarlyAccessInvitation) => ({
  ...i,
  createdAt: i.createdAt.toISOString(),
  sentAt: i.sentAt.toISOString(),
  expiresAt: i.expiresAt.toISOString(),
  revokedAt: iso(i.revokedAt),
  usedAt: iso(i.usedAt),
  workspaceCreatedAt: iso(i.workspaceCreatedAt),
});

export function registerOperatorAccess(api: OpenAPIHono, { db, config, emails, pubsub }: OperatorDeps) {
  const cloud = publicCloudSignup(config);
  const signupJson = async () => {
    const { mode, changedAt } = await signupMode(db);
    return {
      // A mode saved as `open` before the server became its agents' computer opens nothing (`signupOpenToAll`).
      mode: cloud ? ("open" as const) : config.HOST_COMPUTER_TOKEN ? ("invite" as const) : mode,
      forcedOpen: cloud || config.ALLOW_SIGNUP,
      changedAt: iso(changedAt),
      emails: emails === true,
    };
  };

  api.openapi(
    createRoute({
      method: "get",
      path: "/signup",
      tags,
      summary: "Who may sign up",
      responses: { 200: json(Signup), 401: errors[401] },
    }),
    async (c) => c.json(await signupJson(), 200),
  );

  api.openapi(
    createRoute({
      method: "put",
      path: "/signup",
      tags,
      summary: "Open sign-up to everyone, or back to invitation only",
      description: "Private servers can change signup immediately. Orbit Cloud stays open.",
      request: { body: body(z.object({ mode: z.enum(SIGNUP_MODES) })) },
      responses: {
        200: json(Signup),
        ...errors,
        409: errorResponse("Server policy prevents this change (`signup.host_computer` or `signup.public`)"),
      },
    }),
    async (c) => {
      const { mode } = c.req.valid("json");
      if (cloud && mode === "invite") return apiError(c, 409, "signup.public", "Orbit Cloud signup is open");
      if (!cloud && mode === "open" && config.HOST_COMPUTER_TOKEN) {
        return apiError(
          c,
          409,
          "signup.host_computer",
          "This server is its agents' computer (HOST_COMPUTER_TOKEN): people join only by invitation",
        );
      }
      await setSignupMode(db, mode);
      return c.json(await signupJson(), 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/waitlist",
      tags,
      summary: "The waiting list against the invitations",
      responses: { 200: json(Waitlist), 401: errors[401] },
    }),
    async (c) => c.json(await waitlistCounts(db), 200),
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/waitlist/next",
      tags,
      summary: "The next confirmed entries still waiting: Founding Orbis first, then the rest, each oldest first",
      description:
        "Historical entries without a recorded invitation. Skips addresses sign-up wouldn't take and those of blocked accounts; they still count as waiting. `founding=only` keeps the Founding Orbis alone.",
      request: {
        query: z.object({
          limit: z.coerce.number().int().min(1).max(200).default(50),
          founding: z.enum(["only"]).optional().openapi({ description: "`only`: the Founding Orbis alone." }),
        }),
      },
      responses: {
        200: json(
          z
            .object({
              entries: z.array(
                z.object({
                  email: z.string(),
                  locale: Locale,
                  joinedAt: z.string().openapi({ description: "When it joined the list (or the imported time)." }),
                  founding: z.boolean().openapi({ description: "A Founding Orbi: first in line for invites." }),
                }),
              ),
            })
            .openapi("OperatorWaitlistNext"),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { limit, founding } = c.req.valid("query");
      const entries = await waitlistNext(db, limit, { foundingOnly: founding === "only" });
      return c.json({ entries: entries.map((e) => ({ ...e, joinedAt: e.joinedAt.toISOString() })) }, 200);
    },
  );

  const FoundingEntry = z
    .object({
      email: z.string(),
      joinedAt: z.string(),
      confirmed: z.boolean(),
      founding: z.boolean(),
      foundingAt: z.string().nullable(),
      invited: z.boolean().openapi({ description: "It has an early-access invitation, in any state." }),
      hasAccount: z.boolean(),
    })
    .openapi("OperatorFoundingEntry");

  api.openapi(
    createRoute({
      method: "get",
      path: "/founding-orbis",
      tags,
      summary: "The waiting list in invite order, Founding Orbis first",
      description: "`founding=only` keeps the Founding Orbis alone. Paged with `cursor`.",
      request: {
        query: z.object({
          founding: z.enum(["only"]).optional(),
          q: z.string().max(320).optional().openapi({ description: "Part of an address." }),
          limit: z.coerce.number().int().min(1).max(200).default(50),
          cursor: z.string().max(400).optional(),
        }),
      },
      responses: {
        200: json(
          z
            .object({
              total: Count.openapi({ description: "Founding Orbis on the list." }),
              waiting: Count.openapi({ description: "Founding Orbis with no invitation yet." }),
              entries: z.array(FoundingEntry),
              nextCursor: z.string().nullable(),
            })
            .openapi("OperatorFoundingList"),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { founding, q, limit, cursor } = c.req.valid("query");
      const [counts, page] = await Promise.all([
        foundingCounts(db),
        listFounding(db, { only: founding === "only", q, limit, cursor }),
      ]);
      return c.json(
        {
          ...counts,
          nextCursor: page.nextCursor,
          entries: page.entries.map(({ id: _id, grantedBy: _by, ...e }: (typeof page.entries)[number]) => ({
            ...e,
            joinedAt: e.joinedAt.toISOString(),
            foundingAt: iso(e.foundingAt),
          })),
        },
        200,
      );
    },
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/founding-orbis",
      tags,
      summary: "Mark or unmark Founding Orbis by address",
      description: `In one transaction, up to ${FOUNDING_MAX} addresses, deduplicated in lower case. \`grant\` marks the address's account and its waiting list entry (an address not on the list joins it confirmed, first in line); \`revoke\` clears both and keeps the entry. Safe to repeat: what already holds is \`unchanged\`. \`invalid\` holds the indexes of what isn't an address. Recorded in the audit log of every workspace an affected account is in.`,
      request: {
        body: body(
          z.object({
            change: z.enum(["grant", "revoke"]),
            emails: z.array(z.string().max(320)).min(1).max(FOUNDING_MAX),
          }),
        ),
      },
      responses: {
        200: json(
          z
            .object({
              changed: Count,
              unchanged: Count,
              added: Count.openapi({ description: "Addresses that joined the waiting list now." }),
              accounts: Count.openapi({ description: "Accounts marked or unmarked." }),
              invalid: z.array(z.number().int().min(0)),
            })
            .openapi("OperatorFoundingChange"),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { change, emails } = c.req.valid("json");
      const { orgIds, ...result } = await changeFounding(db, change, emails, null);
      await announceFounding(pubsub, orgIds);
      return c.json(result, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "post",
      path: "/waitlist/import",
      tags,
      summary: "Add confirmed addresses to the waiting list",
      description: `In one transaction, up to ${WAITLIST_IMPORT_MAX} entries, deduplicated on the address in lower case. New ones join confirmed, at \`joinedAt\` (a future one reads as now) or else in the list's order; an unconfirmed entry is confirmed; anything else is \`unchanged\`, so a repeat changes nothing. \`invalid\` holds the indexes of the entries that aren't addresses (sign-up's own rule), never the addresses. Imported entries are never sent to the email provider's contacts.`,
      request: {
        body: body(
          z.object({
            entries: z
              .array(
                z.object({
                  email: z.string().max(320),
                  locale: Locale.optional().openapi({ description: "English when absent." }),
                  joinedAt: z.iso.datetime({ offset: true }).optional(),
                }),
              )
              .min(1)
              .max(WAITLIST_IMPORT_MAX),
          }),
        ),
      },
      responses: {
        200: json(
          z
            .object({
              added: Count,
              confirmed: Count.openapi({ description: "Entries already there, unconfirmed until now." }),
              unchanged: Count.openapi({ description: "Already confirmed, or repeated in this call." }),
              invalid: z.array(z.number().int().min(0)),
            })
            .openapi("OperatorWaitlistImport"),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { entries } = c.req.valid("json");
      const result = await importWaitlist(
        db,
        entries.map((e) => ({ ...e, joinedAt: e.joinedAt ? new Date(e.joinedAt) : undefined })),
      );
      return c.json(result, 200);
    },
  );

  api.openapi(
    createRoute({
      method: "get",
      path: "/early-access/invitations",
      tags,
      summary: "Historical invitations, newest first",
      description: "`counts` count every invitation by state, whatever `state` and `q` say.",
      request: {
        query: z.object({
          state: State.optional(),
          q: z.string().max(320).optional().openapi({ description: "Any part of the address, in any case." }),
          limit: z.coerce.number().int().min(1).max(200).default(50),
          cursor: z.string().max(200).optional(),
        }),
      },
      responses: {
        200: json(
          z
            .object({
              invitations: z.array(Invitation),
              counts: z.object({
                sent: Count,
                expired: Count,
                signedUp: Count,
                workspaceCreated: Count,
                revoked: Count,
              }),
              next: z.string().nullable().openapi({ description: "`cursor` for the next page; null on the last one." }),
            })
            .openapi("OperatorInvitationPage"),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const page = await listEarlyAccess(db, c.req.valid("query"));
      return c.json({ ...page, invitations: page.invitations.map(invitationJson) }, 200);
    },
  );
}
