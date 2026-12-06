import { z } from "zod";
import { flag, splitList, wholeNumberUpTo } from "./kinds";
import { longToken } from "./storage";

/* The operator API for your own automation, and the outside services and reports the operator runs. */

const MAKE_ONE = "Generate with `openssl rand -base64 48`.";

/** Comma-separated email addresses, each checked. */
const emails = (tidy?: (entry: string) => string) => splitList(tidy).pipe(z.array(z.email()).optional());

/** An https address of an outside service of yours. */
const httpsService = () => z.url({ protocol: /^https$/ }).optional();

export const operatorApiVars = {
  OPERATOR_API_TOKEN: {
    schema: longToken(),
    description: `Turns on the operator API (ADR 0056): a second listener on \`OPERATOR_API_PORT\` serving \`/api/operator/v1\` to your own automation, which calls it with this value as \`Authorization: Bearer\`. It reaches every workspace and account on the instance, so never expose that port or route it through your reverse proxy. While it is set the server also keeps 90 days of events for it (sign-ups, sign-ins with their IP address, workspaces, agents, runs; metadata only). Unset (default): nothing listens and nothing is kept. ${MAKE_ONE}`,
    section: "Operator",
    example: "<output of openssl rand -base64 48>",
    secret: true,
  },
  OPERATOR_API_READ_TOKEN: {
    schema: longToken(),
    description: `A read-only second token for the operator API, for a caller that looks things up and changes nothing: it works for \`GET\` requests only, never under \`/review\` (what a run or task did), and anything else gets a 403. It still reads every workspace's and account's names, emails and IP addresses, so guard it as closely as the other. Needs \`OPERATOR_API_TOKEN\` and must be different from it. Unset (default): only \`OPERATOR_API_TOKEN\` works. ${MAKE_ONE}`,
    section: "Operator",
    example: "<output of openssl rand -base64 48>",
    secret: true,
  },
  OPERATOR_API_REVEAL_TOKEN: {
    schema: longToken(),
    description: `A third operator API token, for what the other two never do: read one piece of what a workspace wrote (a message, a step of a run, an agent's instructions), one at a time and with a stated reason, to help a member who asked for help or to diagnose a run that failed or stalled (\`POST /reveal/...\`, ADR 0056). Every such read is recorded before it happens and appears in that workspace's audit log. Leave it unset unless a tool of yours needs it: with it you become a reader of your workspaces' content, which you must tell them, and the server keeps what members write in the feedback form for 90 days. Needs \`OPERATOR_API_TOKEN\` and must differ from it and from \`OPERATOR_API_READ_TOKEN\`. Unset (default): everything under \`/reveal\` answers 403 and none of that text is kept. ${MAKE_ONE}`,
    section: "Operator",
    example: "<output of openssl rand -base64 48>",
    secret: true,
  },
  OPERATOR_API_PORT: {
    schema: wholeNumberUpTo(1, 65535, 3001),
    description:
      "The port of the operator API's listener, on the same `HOST`, open only with `OPERATOR_API_TOKEN` or `SURFACE_BRIDGE_TOKEN`. The compose file doesn't publish it; containers on the same Docker network reach it at `orbit:3001`.",
    section: "Operator",
  },
} as const;

export const surfaceVars = {
  SURFACE_BRIDGE_TOKEN: {
    schema: longToken(),
    description: `Turns on the bridge for an outside chat surface (ADR 0187): \`/api/surface/v1\` on the operator API's listener (\`OPERATOR_API_PORT\`), called with this value as \`Authorization: Bearer\` by a separate service of yours that carries people's messages between a chat app and their DM with the workspace's assistant. It can post as any linked person in that DM and read every reply sent to linked people, so never expose that port or route it through your reverse proxy. It opens nothing under \`/api/operator/v1\`, and the operator tokens don't open the bridge. Needs \`SURFACE_NAME\` and \`SURFACE_OPEN_URL\`, and must differ from every operator token. Unset (default): no bridge, nothing kept, no row in the apps. ${MAKE_ONE}`,
    section: "Chat surfaces",
    example: "<output of openssl rand -base64 48>",
    secret: true,
  },
  SURFACE_NAME: {
    schema: z.string().trim().min(1).max(32).optional(),
    description:
      "The chat surface's name as people and the assistant see it, in settings and in the assistant's instructions. Only with `SURFACE_BRIDGE_TOKEN`. Stored links are keyed by its lower-case form, so changing it (even its capitals) silently ends every link.",
    section: "Chat surfaces",
    example: "Example Chat",
  },
  SURFACE_OPEN_URL: {
    schema: z
      .url({ protocol: /^https$/ })
      .refine((url) => url.split("{text}").length === 2, "must hold {text} once")
      .optional(),
    description:
      "An `https://` address that opens a chat with the surface's account with text already filled in: `{text}`, present once, becomes the linking code. Only with `SURFACE_BRIDGE_TOKEN`.",
    section: "Chat surfaces",
    example: "https://chat.example.com/open?text={text}",
  },
  SURFACE_ONLY: {
    schema: emails((entry) => entry.trim().toLowerCase()),
    description:
      "While trying the surface out, only accounts with these emails (separated by commas) may link it, and no one else sees its row. Only with `SURFACE_BRIDGE_TOKEN`. Unset (default): anyone may.",
    section: "Chat surfaces",
    example: "you@example.com",
  },
} as const;

export const operatorVars = {
  SUPPORT_EMAIL: {
    schema: z.email().optional(),
    description:
      "Where people reach whoever runs this server; shown beside a workspace's hold notice, on its suspended screen and on the workspace's own computer when something there fails. Unset (default): they are told to ask the people running the server.",
    section: "Operator",
    example: "support@example.com",
  },
  FEEDBACK_EMAIL: {
    schema: z.email().optional(),
    description:
      "For Orbit Cloud; unset by default. The address where the Orbit team reads feedback: what people send through the apps' feedback form there and what other servers send to its inbox (`POST /api/feedback/inbox`, there only), one email each, nothing kept. A self-hosted server leaves it unset, since its feedback goes to that team (`FEEDBACK_RELAY`).",
    section: "Operator",
    example: "feedback@example.com",
  },
  FEEDBACK_RELAY: {
    schema: flag(false),
    description:
      "Send what a person writes in the feedback form to the Orbit team, who make the app (`FEEDBACK_URL`); the form says so. Only on Send and only that message: the text, the sender's name and address for a reply, the workspace's name, the app's version and any pictures added, never a conversation (https://orbitteam.io/docs/install-on-a-server#data). `false` (default): the apps show no form.",
    section: "Operator",
  },
  FEEDBACK_INBOX: {
    schema: flag(true),
    description:
      "For Orbit Cloud. On Orbit's own servers, accept the feedback other servers send (`POST /api/feedback/inbox`) and mail each to `FEEDBACK_EMAIL`, keeping nothing. `false` stops accepting it. No other server has this route.",
    section: "Operator",
  },
  FEEDBACK_URL: {
    schema: z.url().default("https://app.orbitteam.io/api/feedback/inbox"),
    description: "Where `FEEDBACK_RELAY` posts each feedback, as JSON.",
    section: "Operator",
  },
  OPS_REPORT_EMAIL: {
    schema: emails(),
    description:
      "Who gets the daily stall-and-noise report, one address or several separated by commas: per workspace, where agents stopped while someone waited on them and where they acted for nothing, over the previous UTC day compared with the 7 days before. Workspace names and counts only, never anything anyone wrote. Needs email (`MILLIONSEND_API_KEY` or `SMTP_URL`). Unset (default): no report. `bun run report:autonomy` prints the same table whenever you like.",
    section: "Operator",
    example: "ops@example.com",
  },
  BILLING_URL: {
    schema: httpsService(),
    description:
      "The address of your billing service. Together with `BILLING_LINK_SECRET`, owners and admins get a Plan and billing page, and billing holds and full workspaces get buttons that open it signed in. Unset (default): no billing anywhere.",
    section: "Operator",
    example: "https://billing.example.com",
  },
  BILLING_LINK_SECRET: {
    schema: longToken("; generate one with `openssl rand -base64 48`"),
    description: `Seals the link to the billing service (AES-256-GCM under a key derived from it, valid 5 minutes); the billing service holds the same value. ${MAKE_ONE}`,
    section: "Operator",
    example: "<output of openssl rand -base64 48>",
    secret: true,
  },
  REFERRALS_URL: {
    schema: httpsService(),
    description:
      "The address of your referral service (ADR 0192). Signed-in people get Refer and earn in their menu and at `/refer`, which open it signed in as them. Needs `REFERRALS_LINK_SECRET`, or `BILLING_LINK_SECRET` when this server also has a billing service, to seal the link. Unset (default): no referrals anywhere.",
    section: "Operator",
    example: "https://refer.example.com",
  },
  REFERRALS_LINK_SECRET: {
    schema: longToken("; generate one with `openssl rand -base64 48`"),
    description: `Seals the link to the referral service (AES-256-GCM under a key derived from it, valid 5 minutes); the referral service holds the same value. Unset (default): \`BILLING_LINK_SECRET\` seals it. ${MAKE_ONE}`,
    section: "Operator",
    example: "<output of openssl rand -base64 48>",
    secret: true,
  },
  BILLING_HOLD_NEW_WORKSPACES: {
    schema: flag(false),
    description:
      "Start new workspaces on a payment hold, their agents waiting until the billing service lifts it. Needs `BILLING_URL`, `BILLING_LINK_SECRET` and `OPERATOR_API_TOKEN`.",
    section: "Operator",
  },
  EARLY_ACCESS_MEMBER_INVITES: {
    schema: wholeNumberUpTo(0, 50, 0),
    description:
      "While sign-up is by invitation (ADR 0078), how many early-access invitations each person may send from the app (ADR 0078 addendum of 2026-12-01), one address each, once a workspace they own is active and on no hold (a paid one, where new workspaces wait for payment). An invitation counts when used or still within its 14 days, and comes back if it expires unused. 0 (default): only the operator API invites.",
    section: "Operator",
    example: "5",
  },
  SESSION_SCREENING: {
    schema: flag(false),
    description:
      "For Orbit Cloud; unset by default. While a person controls an agent's screen, read the screen's text to screen it for abuse (needs `OPERATOR_API_TOKEN`).",
    section: "Operator",
  },
  MACHINE_PROVISIONING: {
    schema: z.enum(["off", "external"]).default("off"),
    description:
      "Where workspaces get their computer. `off` (default): people connect computers of their own. `external`: from a provisioner you run (ADR 0056 §10). Each workspace without a ready computer becomes a request it reads on the operator API, its people see the computer being prepared, and the provisioner gives the computer a single-use code to connect with. People can still connect their own computers under Settings › Devices; agents use those when they name them, but always live on the workspace's computer. Needs `OPERATOR_API_TOKEN`; not allowed with `HOST_COMPUTER_TOKEN`.",
    section: "Operator",
  },
  WAKE_AT_RUN_START: {
    schema: flag(false),
    description:
      "Wake a workspace's sleeping computer the moment a person's message, an integration's post or the router's pick starts a run of an agent that thinks on it (a command-line brain), rather than once the run's job is picked up and its context is built, so the wake overlaps both. Not for agents thinking through the API, agents on hold or workspaces that can't work. Off (default): the run asks when it queues for the computer. Matters only with `MACHINE_PROVISIONING=external`.",
    section: "Operator",
  },
} as const;
