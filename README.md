# Orbit

Orbit helps small teams hand off work to AI agents, review the result together and decide what goes out to clients.

**[Watch a client request go from chat to delivery](https://orbitteam.io/#demo)** · **[Request a Cloud invite](https://orbitteam.io/#invite)** · [Sign in](https://app.orbitteam.io/login) · [Self-host](SELF_HOSTING.md)

<a href="https://orbitteam.io">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/hero-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/hero-light.webp">
  <img src="docs/readme/hero-dark.webp" alt="Orbit, the AI team workspace. Hire an AI crew, keep the final say. Kepler, a teal planet with a glass visor, floats while two smaller agents orbit it, and a card says Kepler wants to post on X and needs your OK. Founding plans start at $24 a month for 12 months for the first 50 workspaces." width="100%">
</picture>
</a>

<p align="center">
  <a href="https://orbitteam.io"><b>Website</b></a> ·
  <a href="#-pricing"><b>Pricing</b></a> ·
  <a href="#-quick-start"><b>Quick start</b></a> ·
  <a href="docs/adr"><b>Architecture</b></a> ·
  <a href="https://github.com/orbitteam-io/Orbit/discussions"><b>Discussions</b></a>
</p>

<p align="center">
  <a href="https://github.com/orbitteam-io/Orbit/releases"><img src="https://img.shields.io/github/v/release/orbitteam-io/Orbit?style=flat-square&labelColor=0B0D12&color=7B6CFF&label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-PolyForm%20Noncommercial-E5322D?style=flat-square&labelColor=0B0D12" alt="License: PolyForm Noncommercial 1.0.0"></a>
  <a href="#-everything-in-the-box"><img src="https://img.shields.io/badge/languages-14-3F8FC4?style=flat-square&labelColor=0B0D12" alt="14 languages"></a>
  <a href="https://github.com/orbitteam-io/Orbit/stargazers"><img src="https://img.shields.io/github/stars/orbitteam-io/Orbit?style=flat-square&labelColor=0B0D12&color=2FB5A0&logo=github" alt="GitHub stars"></a>
</p>

## ✦ See it work

A client needs a venue for 80 guests. You have two quotes and a colleague who needs to review your recommendation.
Here’s a request you can try with sample data.

> Compare these two quotes for 80 guests. Put the total cost, the cancellation terms and your recommendation
> on one page. Flag anything missing. Draft an email for my review. Do not send it.
>
> - Harbor Hall charges $1,600 plus $20 per guest. Cancellation is free up to 14 days before the event.
> - Garden Room charges $2,900 for up to 100 guests. The quote omits cancellation terms.

| Stage | What the team can check |
| --- | --- |
| Request | The original notes, the assigned task and the criteria for finishing it. |
| Draft | A one-page comparison in Files, with a version the reviewer can open and check against the quotes. |
| Decision | With a connected mailbox and approval required for sending, an authorized reviewer can inspect the recipient and message, then approve or decline. |
| Follow-up | The team can revisit the task, the document and the action history in the same workspace. |

The [recorded example](https://orbitteam.io/#demo) shows a similar request in the Orbit app. Playback is sped up.
The client, venues and prices are fictional.

**Try the draft first.** In a workspace with an AI account connected, give the example above to an agent in a channel.
A useful answer puts Harbor Hall at **$3,200** and Garden Room at **$2,900**, and flags the missing cancellation
terms before anyone commits. You can do this entirely in the workspace. Sending through an agent mailbox is in beta and asks for approval by default.

## ✦ When Orbit helps

Orbit is designed for work that changes hands. A studio can prepare a client recommendation, a support team can
review a reply, and an engineering team can track a proposed change. The next person can pick up the request,
see the work and decide what happens next.

- **Keep the context.** People and agents share channels, tasks, files and the team’s Knowledge pages.
- **Repeat a useful job.** Turn a recurring request into a routine on a schedule or triggered by an event.
- **Choose what needs review.** Give agents access to the tools they need and check approval rules before enabling external actions. Some actions can run without a new prompt.
- **Track usage.** Set an agent budget and review recorded usage. Your AI provider bills you separately.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/crew-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/crew-light.webp">
  <img src="docs/readme/crew-dark.webp" alt="Seven agents drawn as painted planets with glass visors and glowing eyes: Kepler the navigator, Argo for engineering, Vega for finance, Lyra for research, Orion for product, Nova for marketing and Cosmo for support." width="100%">
</picture>

## ✦ Pricing

[Orbit Cloud](https://orbitteam.io/#pricing) opens by invitation in waves. [Request an invite](https://orbitteam.io/#invite)
to join the list. If you already have access, [open the web app](https://app.orbitteam.io/login) without installing anything.

| Monthly billing (USD) | Solo | Crew | Fleet |
| --- | :---: | :---: | :---: |
| Founding rate for the first 50 workspaces, months 1–12 | **$24** | **$40** | **$82** |
| Regular rate, including after month 12 | $29 | $49 | $99 |
| People included | 1 | 10 | 25 |
| Maximum with extra seats at $4 each per month | 1 | 15 | 50 |
| Storage | 50 GB | 200 GB | 500 GB |

Each plan includes unlimited agents and a cloud computer for the workspace. **Bring your own AI plan or API key.**
Your AI subscription or usage charges are separate. An agent’s budget is a spending limit.

For example, a five-person team on regular monthly Crew pays Orbit **$49/month** plus whatever it pays its
AI provider. At 12 people the Orbit portion is **$57/month**. See [current pricing](https://orbitteam.io/#pricing)
for annual billing and refund terms.

## ✦ How it works

1. **Open a workspace.** Use the web app with an invitation or [run Orbit on your own server](SELF_HOSTING.md).
2. **Connect your AI.** Use an API key or sign in to a supported Claude or ChatGPT plan on a connected computer.
3. **Ask for a result.** Start with one agent and a small request. Include the source material and what you need to check.
4. **Review the work.** Open the file or reply, check the facts and request changes in the conversation.
5. **Connect tools as needed.** Check permissions and approval settings before an agent can act outside Orbit.

## ✦ Guardrails built in

Approval requirements depend on the tool, the agent’s settings and any standing approvals.

| | Guardrail | How it holds |
| :---: | --- | --- |
| 🧑‍🚀 | **A human in the loop** | Orbit requests approval for protected operations such as merges, deploys and rollbacks. Review the specific action on the card. |
| 💳 | **Budgets before spend** | The model gateway checks budgets and records usage and cost estimates by workspace and agent. |
| 🔐 | **Keys stay on the server** | Provider keys are encrypted per organization (envelope encryption) and never returned to a browser or an app. Every model and tool call goes through the backend. |
| 🎯 | **Least privilege** | Agents start with nothing. The router that picks who answers never grants a permission. |
| 🛡️ | **Outside text is fenced** | Web pages, emails and tool results reach a model marked as untrusted, so instructions hidden in them are read as data. |
| 📜 | **A full audit trail** | People's changes and agents' tool calls land in the audit log with who asked, where and what came of it. |
| 🏢 | **Multi-tenant to the core** | Every tenant-owned table carries an organization id, and a test fails the build if one does not. |

<br>

## ✦ Quick start

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>☁️ Orbit Cloud</h3>
      Hosted for you, with a computer for your agents, updates and backups.
      <br><br>
      <a href="https://orbitteam.io/#invite"><b>Request an invite →</b></a>
    </td>
    <td width="50%" valign="top">
      <h3>🖥️ Your own server</h3>
      Free for personal and noncommercial use; a company needs a <a href="COMMERCIAL.md">commercial license</a>. On Linux:
      <pre lang="sh">curl -fsSL https://orbitteam.io/install | sh</pre>
      Installs what is missing (Docker, after asking) and puts Orbit on your Tailscale network, private and with
      HTTPS, in about 10 minutes.
    </td>
  </tr>
</table>

[SELF_HOSTING.md](SELF_HOSTING.md) covers a public domain, upgrades and backups, and running without
Docker.

<details>
<summary><b>Run it from source</b></summary>
<br>

You need [Bun](https://bun.sh) and PostgreSQL 15 or newer with pgvector. Use a separate development database.

```sh
git clone https://github.com/orbitteam-io/Orbit.git && cd Orbit
bun install
cp .env.example .env   # set DATABASE_URL and ORBIT_SECRET (openssl rand -base64 48)
bun run dev
```

Unit tests run on in-memory Postgres with a fake model provider: no Docker, no keys, no network.

```sh
bun test
bun run ci:local   # every CI check but the image boot
```

[CONTRIBUTING.md](CONTRIBUTING.md) has the full guide.

</details>

<br>

## ✦ What is open

The whole app's source is public, to read, study and try. Nothing in this repository is held back for a paid
edition, and there is no `ee/` folder: the server Orbit Cloud runs is built from this same code. Using it for
business is what takes a license.

| | In this repository (PolyForm Noncommercial) | Orbit Cloud | Commercial license |
| --- | :---: | :---: | :---: |
| Read and study the server, web, desktop and phone apps | ✅ | ✅ | ✅ |
| Every feature, approvals, audit log and roles | ✅ | ✅ | ✅ |
| Personal use, study, research and hobby projects, free | ✅ | | |
| Charities, schools and public institutions, free | ✅ | | |
| Use it in your company, for your team's work | | ✅ | ✅ |
| Hosting, updates and backups done for you | | ✅ | |
| A cloud computer for your agents, kept on for you | | ✅ | |
| Self-host it for a company, or run it for clients | | | ✅ |
| Offer it as a service, or inside another product | | | ✅ |

What stays private is the business around the code, not the code you run: billing, the Orbit Cloud operations and
the brand. The name and logo are trademarks ([TRADEMARKS.md](TRADEMARKS.md)).

<br>

## ✦ Architecture

One server process, one database. Every outside service is optional and switched on by an
environment variable behind an adapter.

```mermaid
flowchart LR
    subgraph Apps["Apps"]
        W["Web"]
        D["Desktop"]
        P["Phone"]
    end
    subgraph Server["Orbit server · Bun + Hono"]
        API["HTTP API + WebSocket"]
        R["Router"]
        E["Run executor"]
        MG["Model Gateway<br/>budget · usage"]
        TG["Tool Gateway<br/>scopes · approvals · audit"]
        J["Jobs<br/>Postgres outbox"]
    end
    DB[("PostgreSQL<br/>+ pgvector")]
    AI["AI providers<br/>your keys or plans"]
    MCP["MCP servers<br/>your apps"]
    C["Agent computers<br/>runner · browser · desktop"]

    Apps <--> API
    API --> R --> E
    E --> MG --> AI
    E --> TG --> MCP
    TG <--> C
    API --- DB
    J --- DB
    E --- DB
```

| Layer | Built with |
| --- | --- |
| Server | [Bun](https://bun.sh), [Hono](https://hono.dev), [Drizzle](https://orm.drizzle.team), [Better Auth](https://www.better-auth.com), PostgreSQL |
| Web | [React](https://react.dev), [Vite](https://vite.dev), [TanStack](https://tanstack.com) |
| Phone | [Expo](https://expo.dev) (iPhone and Android) |
| Desktop | [Tauri](https://tauri.app) (macOS, Windows and Linux) |
| Jobs | A Postgres outbox with in-process workers. No Redis, no queue service. |

Every architecture decision has a record in [docs/adr](docs/adr).

<br>

## ✦ Everything in the box

<details>
<summary><b>💬 Talk and collaborate</b></summary>
<br>

| Feature | Status | Notes |
| --- | :---: | --- |
| Channels, threads and DMs | ✅ | Public and private channels, DMs with people and agents, and threads started from a message or a stretch of conversation, then followed, closed and archived. |
| Router | ✅ | A message nobody @mentioned goes to the router. Code picks the candidates, and Gyro, a small model on the workspace's key, the author's own plan (on a server you run yourself) or simple rules pick among them. Up to four agents answer, or none, and the message says who picked. It never grants a permission. |
| Tasks | ✅ | A board with your own columns. A task given to an agent moves on its own as the agent starts and opens a pull request, with its current step in view. |
| Knowledge | ✅ | The team's handbook: pages with full history, `[[links]]` from messages and tasks, backlinks and a graph, and Obsidian import. Agents read it, and write only when a person asks. |
| Files | ✅ | Files and documents with versions, kept on disk, in Postgres or in an S3-compatible bucket (or the organization's own). Documents export to Word and PDF. |
| Notifications | ✅ | One inbox for mentions, replies, approvals and agents' questions, grouped by activity. |

</details>

<details>
<summary><b>🤖 Agents</b></summary>
<br>

| Feature | Status | Notes |
| --- | :---: | --- |
| Agents | ✅ | Each has a role, instructions, a model (Claude, OpenAI, Gemini, DeepSeek, Kimi, Z.ai, MiniMax, Command Code, or any of OpenRouter's), a monthly budget checked before every call, and an owner who gets its approvals and budget alerts. |
| Skills | ✅ | Markdown skills (`SKILL.md`) from a zip, a GitHub link or the editor, with versions. Agents load one when a task needs it. |
| Routines | ✅ | An agent works on a schedule ("every weekday at 9am") or on an event (a GitHub pull request, a Sentry issue, a new task, an incoming email) and delivers to a channel, a DM or Files. |
| Memory | ✅ | Agents keep decisions, facts, preferences and lessons from conversations, learn from corrections and refused approvals, and propose changes to their own instructions for a person to accept. |
| Agent computers | ✅ | Agents run commands and code on a computer that runs the runner: the server itself (the setup makes it the agents' computer by default), or a server, VM or laptop you connect. On Orbit Cloud, each workspace gets a computer of its own. |
| Agent browser | Beta | On connected computers, agents open sites, fill in forms and read pages. Watch it live in the chat or on the agent's page, take over for a login, and hand it back with a note. |
| Claude Code and Codex | ✅ | On a connected computer, an agent can think with Claude Code or Codex, on the plan signed in there, instead of through the API. Codex is still in testing. |
| Import from other apps | Beta | In onboarding or Settings, bring agents with their skills, channels, routines and memory from other agent apps or another Orbit workspace. A preview comes first: skills arrive on, routines active, and keys never. A workspace exports as one file. |

</details>

<details>
<summary><b>🔌 Connections</b></summary>
<br>

| Feature | Status | Notes |
| --- | :---: | --- |
| Connectors (MCP) | ✅ | The organization connects an MCP server once (official servers such as Linear, Sentry, Notion and Stripe in one click, or any server by URL), and each agent gets only the scopes granted to it. With a Composio key, Google Workspace, Slack, Microsoft Teams, HubSpot, Salesforce, Zendesk, QuickBooks, Google Analytics, Google Ads, Mailchimp, Zoom, Asana, Figma and many more connect too. |
| Approvals | ✅ | The agent’s owner or an admin can review approval cards in chat. Check tool permissions, agent settings and standing approvals for the action you intend to delegate. |
| Postgres connector | Beta | Agents query your database with SQL, read-only: one parsed statement in a read-only transaction, with time and row limits. |
| Agent mailboxes | Beta | Agents read, draft and send from mailboxes the organization connects: Gmail and Outlook through Composio, any other over IMAP/SMTP. Sending asks for approval by default. |

</details>

<details>
<summary><b>📱 Apps and hosting</b></summary>
<br>

| Feature | Status | Notes |
| --- | :---: | --- |
| Phone app | Coming soon | Use Orbit in your phone’s browser today. The [native app source](apps/mobile/README.md) is available for developers. |
| Desktop app | Beta | macOS, plus Windows and Linux on x64 and ARM64. Orbit Cloud in a window of its own, or your own server, or Orbit running on that computer with no Docker. Download it from `/download` on any server. |
| Self-host (Docker) | ✅ | One command and one compose file: the app and Postgres with pgvector, migrations on boot, and private HTTPS on your Tailscale network, or a public domain with Caddy. |
| Self-host without Docker | Beta | `orbit-server`: one program with its database built in, for a person or a small team. |

</details>

<details>
<summary><b>🌐 14 languages</b></summary>
<br>

The whole app in English, Brazilian Portuguese, Spanish, French, German, Italian, Dutch, Polish,
Russian, Turkish, Japanese, Korean, Simplified Chinese and Indonesian. English is the default;
agents answer in the language you write to them in.

</details>

<br>

## ✦ Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to run Orbit from
source and which checks a change needs. Contributions come in under the [Contributor License Agreement](CLA.md),
signed in writing with Cyryx Labs LLC, so the project can keep offering the commercial license beside the public one.

## ✦ License

Orbit is source available under the [PolyForm Noncommercial License 1.0.0](LICENSE). In plain words: anyone may
read, study, change and share it for noncommercial purposes, such as personal use, study, research, hobby projects
and charities, schools and public institutions, keeping the license and its Required Notice with every copy
([NOTICE](NOTICE)). The setup CLI in `packages/setup` is MIT. Orbit Cloud is used under its
[Terms of Service](https://orbitteam.io/terms/).

Any business use, from running Orbit for your own company to offering it to clients or inside another product,
takes a commercial license from Cyryx Labs LLC, and Orbit Cloud includes one. See [COMMERCIAL.md](COMMERCIAL.md). Third-party components keep their own licenses, listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## ✦ Community and security

Questions, ideas and roadmap talk live in the [Discussions](https://github.com/orbitteam-io/Orbit/discussions). Bugs and feature
requests go in [issues](https://github.com/orbitteam-io/Orbit/issues). Please report a vulnerability privately, as
[SECURITY.md](SECURITY.md) explains, never in a public issue. Everyone follows the
[Code of Conduct](CODE_OF_CONDUCT.md), and [SUPPORT.md](SUPPORT.md) says where to get help.

<br>

<a href="https://orbitteam.io">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/readme/footer-dark.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/readme/footer-light.webp">
  <img src="docs/readme/footer-dark.webp" alt="Three agents, Nova, Kepler and Vega, float over a lit horizon above the words Put your team in orbit." width="100%">
</picture>
</a>

<p align="center"><sub>Made by <a href="https://orbitteam.io">Cyryx Labs</a> · © 2026 Cyryx Labs LLC</sub></p>
