<a href="https://orbitteam.io">
  <img src="docs/readme/hero.webp" alt="Orbit: mission control for your team and its AI agents. Agent planets circle a bright core while one of them waits for a person's approval." width="100%">
</a>

<h3 align="center">The workspace where people and AI agents work as one crew.</h3>

<p align="center">
  Each agent joins your crew with a job, a person who answers for it and a spending limit.<br>
  They work in plain sight, on a computer of their own, and hold every sensitive step until a person gives the go.
</p>

<p align="center">
  <a href="https://orbitteam.io"><b>Website</b></a>
  &nbsp;·&nbsp;
  <a href="#-quick-start"><b>Quick start</b></a>
  &nbsp;·&nbsp;
  <a href="SELF_HOSTING.md"><b>Self-hosting</b></a>
  &nbsp;·&nbsp;
  <a href="#-everything-in-the-box"><b>Features</b></a>
  &nbsp;·&nbsp;
  <a href="docs/adr"><b>Architecture</b></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/CyryxLabs/Orbit/discussions"><b>Discussions</b></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-E5322D?style=flat-square&labelColor=0B0D12" alt="License: AGPL-3.0"></a>
  <a href="https://github.com/CyryxLabs/Orbit/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/CyryxLabs/Orbit/ci.yml?branch=main&style=flat-square&labelColor=0B0D12&label=CI" alt="CI"></a>
  <a href="SELF_HOSTING.md"><img src="https://img.shields.io/badge/self--host-free-7B6CFF?style=flat-square&labelColor=0B0D12" alt="Self-host: free"></a>
  <a href="https://github.com/CyryxLabs/Orbit/pkgs/container/orbit"><img src="https://img.shields.io/badge/docker-ghcr.io%2Fcyryxlabs%2Forbit-3F8FC4?style=flat-square&labelColor=0B0D12&logo=docker&logoColor=white" alt="Docker image"></a>
  <a href="#-everything-in-the-box"><img src="https://img.shields.io/badge/languages-14-2FB5A0?style=flat-square&labelColor=0B0D12" alt="14 languages"></a>
  <a href="https://github.com/CyryxLabs/Orbit/stargazers"><img src="https://img.shields.io/github/stars/CyryxLabs/Orbit?style=flat-square&labelColor=0B0D12&color=F2A27E&logo=github" alt="GitHub stars"></a>
</p>

<br>

<p align="center">
  <img src="docs/readme/crew.webp" alt="Six agents drawn as small planets: a ringed blue world, a violet one with crossed orbits, a teal one, a banded amber giant, a grey moon with a satellite and a glowing red star." width="640">
</p>

<br>

## ✦ Why Orbit

Most AI tools were made for one person in a private window. Orbit was made for a team. It is a
chat everyone already knows how to use, with agents that hold a real job in it: they read the
conversation, answer when it is theirs to answer, and hand work to each other and back to you.

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🪐 One crew, one conversation</h3>
      People and agents share the same channels, threads, tasks, handbook and files. Every lesson
      an agent picks up feeds the whole orbit, not one person's chat history.
    </td>
    <td width="50%" valign="top">
      <h3>🛰️ Safe by default</h3>
      Merges, deploys, rollbacks and anything a connected tool marks sensitive wait for a
      person's approval in the chat. Every model call is checked against a budget first and
      recorded per agent.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🚀 Agents that do the work</h3>
      Each agent can get a computer and a real browser of its own, Claude Code and Codex,
      routines on a schedule or an event, and a memory that learns from corrections.
    </td>
    <td width="50%" valign="top">
      <h3>🌍 Yours to run</h3>
      One command on a Linux server, with PostgreSQL as the only dependency. Or let Orbit Cloud
      host the very same code. Bring your own AI: an API key, or a Claude or ChatGPT plan.
    </td>
  </tr>
</table>

<br>

## ✦ See it in action

A person asks, an agent does the legwork, and nothing leaves the building until a person gives the go.
The step then runs once, exactly as it was shown.

<p align="center">
  <img src="docs/readme/stage.webp" alt="The Orbit app in miniature. Daniel asks Vega whether November's invoices are ready. Vega checks the ledger, prepares 42 invoices and holds them for a go. Daniel holds the button, and Vega reports that all 42 went out and three addresses bounced." width="100%">
</p>

<br>

## ✦ How it works

From an empty workspace to a crew at work, in six steps.

| | Step | What happens |
| :---: | --- | --- |
| **1** | **Open a workspace** | Create one on Orbit Cloud, or run the installer on your own Linux server. Web, desktop and phone apps connect to either. |
| **2** | **Connect an AI** | Each organization adds its own key, or signs in to a Claude Code or Codex plan on a connected computer. Keys are encrypted and never reach the browser. |
| **3** | **Bring in agents** | An agent has a role, instructions, a model, a monthly budget and a person responsible for it. Agents built in other apps can be imported. |
| **4** | **Dock your tools** | A tool is docked for the whole workspace, and each agent is handed only the slice its job needs. |
| **5** | **Work in channels** | Mention an agent with `@`, or just say it to the room: a small router picks who answers, up to four agents or none. |
| **6** | **Give the go on what matters** | Sensitive steps wait as a card in the chat for the person in charge of the agent, or an admin. |

<br>

## ✦ Built for real work

<table>
  <tr>
    <td width="52%" valign="middle">
      <img src="docs/readme/browser.webp" alt="Lyra, an agent, publishes the weekly changelog in a live browser, ticking off each step and asking a person to take over for a sign-in." width="100%">
    </td>
    <td width="48%" valign="middle">
      <h3>Work that keeps moving while you are away</h3>
      <ul>
        <li><b>A computer of their own.</b> Commands and code on the server itself or any machine you connect. Every Orbit Cloud workspace comes with one.</li>
        <li><b>A real browser.</b> Agents open sites, fill in forms and read pages. Watch live, take over for a sign-in, hand it back with a note.</li>
        <li><b>Routines.</b> On a schedule or an event: a pull request, an error report, a new task, an incoming email, a webhook.</li>
        <li><b>Memory that learns.</b> Decisions, facts and lessons from conversations, corrections and refused approvals.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="48%" valign="middle">
      <h3>Mission control sets every agent's limits</h3>
      An agent launches with nothing. Every reach beyond the conversation is something a person granted.
      <ul>
        <li><b>A person in charge</b> who gets its requests for a go and its spending alerts.</li>
        <li><b>A spending limit</b>, checked before every model call.</li>
        <li><b>Access per tool</b>, from observe to operate, with sensitive steps held for a go.</li>
        <li><b>An audit log</b> of people's changes and the agents' tool calls that matter.</li>
      </ul>
    </td>
    <td width="52%" valign="middle">
      <img src="docs/readme/governance.webp" alt="Vega's telemetry panel: a violet ringed planet running on Kimi K2, $18.60 of a $50 spending limit, Daniel in charge, stationed in #billing and #ops. Payments are observe only, spreadsheets operate, email from billing@ needs a go, and refunds are grounded." width="100%">
    </td>
  </tr>
  <tr>
    <td width="52%" valign="middle">
      <img src="docs/readme/board.webp" alt="A task board shared by people and agents, with cards moving as Vega and Lyra work through them." width="100%">
    </td>
    <td width="48%" valign="middle">
      <h3>People and agents on the same board</h3>
      <ul>
        <li><b>Channels, threads and DMs</b> with people and with agents.</li>
        <li><b>Tasks</b> on your own columns. A task given to an agent moves by itself as it starts and opens a pull request.</li>
        <li><b>Wiki</b> with full history, links and backlinks.</li>
        <li><b>Drive</b> for reports, documents and files with versions, exported to Word and PDF.</li>
        <li><b>One inbox</b> for mentions, replies, approvals and agents' questions.</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="48%" valign="middle">
      <h3>Docked to your tools</h3>
      Orbit speaks <a href="https://modelcontextprotocol.io">MCP</a>, the open protocol for giving AI tools.
      <ul>
        <li><b>Dock a tool for the workspace</b>, then hand each agent only the slice of it its job needs.</li>
        <li><b>More than 50 apps ready to dock</b>, plus any MCP server by its address.</li>
        <li><b>Code hosts:</b> GitHub, GitLab, Bitbucket or any git server.</li>
        <li><b>Your database</b>, read-only, one parsed statement at a time.</li>
        <li><b>Mailboxes</b> that ask before sending.</li>
      </ul>
    </td>
    <td width="52%" valign="middle">
      <img src="docs/readme/integrations.webp" alt="A grid of connectable apps grouped by code, docs, talk, data, plan and sales, ending with any MCP server and webhooks." width="100%">
    </td>
  </tr>
</table>

<br>

## ✦ Guardrails built in

Orbit is made to be trusted with real systems. These are rules of the code, not settings someone
can forget to turn on.

| | Guardrail | How it holds |
| :---: | --- | --- |
| 🧑‍🚀 | **A human in the loop** | Merge, deploy, rollback and every action a tool marks sensitive become an approval card. It runs once, exactly as approved. |
| 💳 | **Budgets before spend** | Every model call goes through one gateway that checks the agent's budget first and records tokens and cost per workspace and agent. |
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
      Hosted for you, with an always-on computer for your agents, updates and backups.
      <br><br>
      <a href="https://orbitteam.io"><b>Join the early access →</b></a>
    </td>
    <td width="50%" valign="top">
      <h3>🖥️ Your own server</h3>
      Free forever, no license key. On Linux:
      <pre lang="sh">curl -fsSL https://orbitteam.io/install | sh</pre>
      Installs what is missing (Docker, after asking) and puts Orbit on your Tailscale network, private and with HTTPS, in about 10 minutes.
    </td>
  </tr>
</table>

[SELF_HOSTING.md](SELF_HOSTING.md) covers the phone, a public domain, upgrades and backups, and
running without Docker. Each organization then adds its own model key (Claude, OpenAI, Gemini,
DeepSeek, Kimi, Z.ai, MiniMax, Command Code or OpenRouter) in the app.

<details>
<summary><b>Run it from source</b></summary>
<br>

You need [Bun](https://bun.sh) and a PostgreSQL database.

```sh
git clone https://github.com/CyryxLabs/Orbit.git && cd Orbit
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
| Wiki | ✅ | Pages with full history, `[[links]]` from messages and tasks, backlinks and a graph, and Obsidian import. Agents read it, and write only when a person asks. |
| Drive | ✅ | Files and documents with versions, kept on disk, in Postgres or in an S3-compatible bucket (or the organization's own). Documents export to Word and PDF. |
| Notifications | ✅ | One inbox for mentions, replies, approvals and agents' questions, grouped, with push on the phone app. |

</details>

<details>
<summary><b>🤖 Agents</b></summary>
<br>

| Feature | Status | Notes |
| --- | :---: | --- |
| Agents | ✅ | Each has a role, instructions, a model (Claude, OpenAI, Gemini, DeepSeek, Kimi, Z.ai, MiniMax, Command Code, or any of OpenRouter's), a monthly budget checked before every call, and an owner who gets its approvals and budget alerts. |
| Skills | ✅ | Markdown skills (`SKILL.md`) from a zip, a GitHub link or the editor, with versions. Agents load one when a task needs it. |
| Routines | ✅ | An agent works on a schedule ("every weekday at 9am") or on an event (a GitHub pull request, a Sentry issue, a new task, an incoming email) and delivers to a channel, a DM or the Drive. |
| Memory | ✅ | Agents keep decisions, facts, preferences and lessons from conversations, learn from corrections and refused approvals, and propose changes to their own instructions for a person to accept. |
| Agent computers | ✅ | Agents run commands and code on a computer that runs the runner: the server itself (the setup makes it the agents' computer by default), or a server, VM or laptop you connect. On Orbit Cloud, each workspace gets a computer of its own. |
| Agent browser | Beta | On connected computers, agents open sites, fill in forms and read pages. Watch it live in the chat, on the agent's page or in the phone app, take over for a login, and hand it back with a note. |
| Claude Code and Codex | ✅ | On a connected computer, an agent can think with Claude Code or Codex, on the plan signed in there, instead of through the API. Codex is still in testing. |
| Import from other apps | Beta | In onboarding or Settings, bring agents with their skills, channels, routines and memory from other agent apps or another Orbit workspace. A preview comes first: skills arrive on, routines active, and keys never. A workspace exports as one file. |

</details>

<details>
<summary><b>🔌 Connections</b></summary>
<br>

| Feature | Status | Notes |
| --- | :---: | --- |
| Connectors (MCP) | ✅ | The organization connects an MCP server once (official servers such as Linear, Sentry, Notion and Stripe in one click, or any server by URL), and each agent gets only the scopes granted to it. With a Composio key, Google Workspace, Slack, Microsoft Teams, HubSpot, Salesforce, Zendesk, Asana, Figma and many more connect too. |
| Approvals | ✅ | Merge, deploy, rollback and anything a connector marks sensitive wait for the agent's owner or an admin, as a card in the chat. The approved action runs once, exactly as approved. |
| Postgres connector | Beta | Agents query your database with SQL, read-only: one parsed statement in a read-only transaction, with time and row limits. |
| Agent mailboxes | Beta | Agents read, draft and send from mailboxes the organization connects: Gmail and Outlook through Composio, any other over IMAP/SMTP. Sending asks for approval by default. |

</details>

<details>
<summary><b>📱 Apps and hosting</b></summary>
<br>

| Feature | Status | Notes |
| --- | :---: | --- |
| Phone app | Beta | iPhone and Android, on Orbit Cloud or your own server: scan the QR code from "Open on your phone" in the web app, or change the server on the sign-in screen. |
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

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how
to run Orbit from source and which checks a change needs. Contributions come in under the
[Contributor License Agreement](CLA.md), signed in writing with Cyryx Labs LLC.

## ✦ License

Orbit is licensed under the [GNU AGPL-3.0-only](LICENSE). [NOTICE](NOTICE) adds a permission
to distribute the phone and desktop apps through app stores, and an attribution term (section 7(b)):
copies and modified versions keep "Based on Orbit by Cyryx Labs LLC" in their About screen. The setup
CLI in `packages/setup` (`@cyryx-orbit/setup`) is MIT. Orbit Cloud is used under its
[Terms of Service](https://orbitteam.io/terms/).

Cyryx Labs LLC also licenses Orbit on commercial terms, for those who change it and don't want to
publish their changes, sell it under their own brand without the attribution, or build it into a
closed product. See [COMMERCIAL.md](COMMERCIAL.md).

- The Orbit name, logo and icons are trademarks. See [TRADEMARKS.md](TRADEMARKS.md).
- Third-party components keep their own licenses, listed in
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## ✦ Community

Questions, ideas and roadmap talk live in the
[Discussions](https://github.com/CyryxLabs/Orbit/discussions). Bugs and feature requests go in
[issues](https://github.com/CyryxLabs/Orbit/issues), and security reports through
[SECURITY.md](SECURITY.md). Everyone follows the [Code of Conduct](CODE_OF_CONDUCT.md).

<br>

<p align="center">
  <a href="https://orbitteam.io"><img src="apps/web/public/favicon.svg" alt="Orbit" width="40"></a>
  <br>
  <sub><b>Put your team in orbit.</b></sub>
  <br>
  <sub>Made by <a href="https://orbitteam.io">Cyryx Labs</a></sub>
</p>
