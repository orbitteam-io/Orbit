import { z } from "zod";
import { flag, optionalText, wholeNumber, wholeNumberUpTo } from "./kinds";

/* The server's own email, Composio (agents' Gmail and Outlook, and connectors through it), and agents' IMAP mail. */

export const emailVars = {
  MILLIONSEND_API_KEY: {
    schema: optionalText(),
    description:
      "A MillionSend API key, for transactional email: invitations, password resets, email verification, budget and approval alerts. With neither it nor `SMTP_URL`, emails go to the log instead of being sent, and password reset and email verification stay off.",
    section: "Email",
    secret: true,
  },
  MILLIONSEND_API_URL: {
    schema: z.url().default("https://api.millionsend.com"),
    description:
      "The base URL of the email API that `MILLIONSEND_API_KEY` is for. Any Resend-compatible API works, such as Resend or a MillionSend you host.",
    section: "Email",
  },
  SMTP_URL: {
    // Parsed in full rather than prefix-checked: nodemailer prints a URL it can't parse, password and all, before it
    // throws at boot.
    schema: z
      .url({
        protocol: /^smtps?$/,
        error: "must be an smtp:// or smtps:// URL, with any / # ? in the user and password percent-encoded",
      })
      .optional(),
    description:
      "An SMTP server for transactional email when `MILLIONSEND_API_KEY` isn't set. `smtps://` is implicit TLS (port 465); `smtp://` is STARTTLS (port 587), which is then required, unless `?requireTLS=false` at the end allows a relay without TLS on a network you trust. Percent-encode special characters in the user and password.",
    section: "Email",
    example: "smtps://user:password@smtp.example.com:465",
    secret: true,
  },
  EMAIL_FROM: {
    schema: optionalText(),
    description:
      "Who transactional emails come from, such as `Orbit <ping@example.com>`; your email provider must have verified its domain. Default: `Orbit <ping@HOST>`, HOST being `PUBLIC_URL`'s host, and on Orbit Cloud (https://app.orbitteam.io) `Orbit <ping@orbitteam.io>`.",
    section: "Email",
  },
  EMAIL_ART: {
    schema: z.enum(["auto", "attach"]).default("auto"),
    description:
      "Where emails load their pictures from. `auto`: this server's `/email/` when its address is public, else attached to each message. `attach`: always attached, for a server outsiders can't reach.",
    section: "Email",
  },
} as const;

export const composioVars = {
  COMPOSIO_API_KEY: {
    schema: optionalText(),
    description:
      "A Composio project API key, for agents' Gmail and Outlook mailboxes (ADR 0038) and for the connectors that go through Composio, such as Google Drive and Slack (ADR 0107). Without it Gmail and Outlook are missing from the email connectors and those services can't be connected; IMAP mailboxes still work.",
    section: "Composio",
    secret: true,
  },
  COMPOSIO_WEBHOOK_SECRET: {
    schema: optionalText(),
    description:
      "The signing secret of the Composio webhook subscription (Standard Webhooks), which points at `{PUBLIC_URL}/api/webhooks/composio`. Without it, new Gmail or Outlook mail can't wake routines, and an expired connected account shows only when a call fails.",
    section: "Composio",
    secret: true,
  },
  COMPOSIO_GMAIL_AUTH_CONFIG_ID: {
    schema: optionalText(),
    description:
      "An optional Composio auth config for Gmail (`ac_…`). Unset, one on Composio's managed Google app is made on first use; set it to use your own Google OAuth app (white label).",
    section: "Composio",
  },
  COMPOSIO_OUTLOOK_AUTH_CONFIG_ID: {
    schema: optionalText(),
    description:
      "An optional Composio auth config for Outlook (`ac_…`). Unset, one on Composio's managed Microsoft app is made on first use.",
    section: "Composio",
  },
  COMPOSIO_AUTH_CONFIGS: {
    schema: z
      .string()
      .regex(/^\s*([a-z0-9_]+\s*=\s*ac_[A-Za-z0-9_-]+\s*)(,\s*[a-z0-9_]+\s*=\s*ac_[A-Za-z0-9_-]+\s*)*$/, {
        error: "must be toolkit=ac_… pairs separated by commas",
      })
      .optional(),
    description:
      "Composio auth configs for connectors as `toolkit=ac_…` pairs separated by commas: your own OAuth app made in Composio's dashboard, or a white label. Each takes the place of Composio's own app for its toolkit.",
    section: "Composio",
    example: "googledrive=ac_abc123,slack=ac_def456",
  },
  COMPOSIO_CALLS_PER_MONTH: {
    schema: wholeNumber(0, 0),
    description:
      "How many Composio tool calls one workspace may make in a calendar month (UTC), connectors and mailboxes together. Once reached, its Composio tools stop until the month turns and its admins are told. 0: no limit (a self-hosted server pays for its own Composio project).",
    section: "Composio",
  },
} as const;

export const agentMailVars = {
  MAIL_IMAP_ENABLED: {
    schema: flag(true),
    description: "Offer agents IMAP/SMTP mailboxes (iCloud, hosting providers, any mail server). `false` hides them.",
    section: "Email for agents",
  },
  MAIL_POLL_SECONDS: {
    schema: wholeNumberUpTo(60, 3600, 300),
    description: "How often, in seconds, IMAP folders that routines watch are checked for new mail.",
    section: "Email for agents",
  },
} as const;

export const emailExtraVars = {
  EMAIL_REPLY_TO: {
    schema: optionalText(),
    description: "An optional Reply-To address for transactional emails.",
    section: "Email",
  },
  APPROVAL_REMINDER_HOURS: {
    schema: z.coerce.number().min(0.25).max(23).default(4),
    description:
      "After this many hours, approvers get an email digest of the requests still waiting on them (requests expire after 24 hours).",
    section: "Email",
  },
} as const;
