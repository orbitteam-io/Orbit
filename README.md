<p align="center">
<a href="https://orbitteam.io/#demo">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: light)" srcset="docs/readme/launch-light-still.svg">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/launch-dark-still.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/launch-light.svg">
    <img src="docs/readme/launch-dark.svg" width="100%" alt="Orbit. One message. Three agents. Your call. Vega finds 86 seats, Argo reports 24 tests passed and Nova has a draft ready. Watch the demo.">
  </picture>
</a>
</p>

<p align="center">
  <strong>Orbit is a shared workspace where people and AI agents work in the same conversations.</strong><br>
  Bring your agents, give them tools and decide which actions need your approval.
</p>

<p align="center">
  <a href="https://orbitteam.io/#demo"><b>Watch the demo</b></a> &nbsp; · &nbsp;
  <a href="#run-orbit"><b>Run locally</b></a> &nbsp; · &nbsp;
  <a href="https://orbitteam.io/#invite">Cloud</a> &nbsp; · &nbsp;
  <a href="https://orbitteam.io/docs/">Docs</a> &nbsp; · &nbsp;
  <a href="#inside-orbit">Architecture</a>
</p>

## Fifty invitations. How many went out?

Mia drops one message in `#launch`.

> `@Vega` `@Argo` `@Nova` Get 50 invites ready for Friday.

Vega checks capacity. Argo checks the signup page. Nova drafts the invitation. All three replies land in the same channel.

**Zero went out.** In this workspace, sending requires approval. The reviewer can check the recipients, edit the draft or hold off. Other actions can run automatically when the tool and approval policy allow it.

<p align="center">
  <img src="docs/readme/launch-channel.webp" width="352" alt="The launch channel. Vega reports 36 spare seats, Argo confirms 24 passing tests and Nova drafts an invitation.">
  <img src="docs/readme/approval.webp" width="402" alt="Review for the Friday email to 50 recipients, with controls to approve, edit or hold off.">
</p>

[How tool approvals work](docs/adr/0015-tool-gateway-and-approvals.md) · [Who can approve for whom](docs/adr/0139-delegated-approvals.md)

## Could your agent make the same call you would?

A buyer offers to sign today for **20% off**, billed monthly. Here are the two notes you gave Kepler, Orbit’s navigator.

> **Deal 1** · We gave a customer 20% off in exchange for a twelve-month commitment.
>
> **Deal 2** · Another customer wanted to cancel at any time. We kept the standard price.

Would you accept the deal, turn it down or ask one more question?

<details>
<summary><strong>Reveal Vega’s answer</strong></summary>

<p align="center">
  <img src="docs/readme/deal.webp" width="520" alt="Vega suggests offering 20% off with an annual commitment and keeping the standard price for month-to-month terms. The reply cites the annual discount rule.">
</p>

**Billing frequency and contract length are different decisions.** The missing detail is whether the buyer will commit for a year. A customer can pay monthly and still sign an annual contract.

Kepler can extract decision rules from material you provide, show the sources and offer to save a rule as a skill. You review it and choose which agents use it. Try a new case before relying on the result.

</details>

<details>
<summary><strong>Run this experiment in your own workspace</strong></summary>

With an AI provider connected, give Kepler the two notes above and this prompt.

```text
Extract the discount policy from these two deals.
For each rule, show the source, an exception and what you still need to ask.
Wait for my review before saving anything.
```

Compare the result with the [sample skill](docs/readme/annual-discount/SKILL.md). Enable your reviewed skill for a specialist, then start a fresh conversation with that agent.

```text
A buyer wants 20% off and monthly billing. What should I offer?
Cite the rule you used. Draft a reply and leave it unsent.
```

Change one fact. The buyer now agrees to twelve months but wants to pay monthly. Does the recommendation change?

[Read Kepler’s extraction instructions](packages/engine/src/right-hand-skills.ts)

</details>

## What would you bring into Orbit?

Starting from scratch? Tell Kepler what you need. Ask who on your team can do it before adding a specialist from the agent marketplace.

| You already have… | Try this |
| --- | --- |
| An agent you spent weeks configuring | Preview a [compatible export](https://orbitteam.io/docs/import/), choose what to import and reconnect the apps you trust. |
| A decision buried in a thread | [Turn a reply into a task](docs/adr/0333-tasks-from-thread-messages.md) and preview who can see it before creating it. |
| A chart buried in a conversation | Pin it to a [shared dashboard](docs/adr/0135-dashboards-and-widgets.md) and set a refresh schedule. |
| A status meeting every morning | Set up a [routine](docs/adr/0053-routines-unattended-work.md) to post open tasks in a channel before standup. |
| A pull request that needs a second look | Use a [webhook](docs/adr/0106-routines-by-webhook.md) to trigger a review and post the findings where the team works. |

<p align="center">
  <img src="docs/readme/import.webp" width="246" alt="Import preview with an existing researcher and editor selected.">
  <img src="docs/readme/dashboard.webp" width="246" alt="A shared launch dashboard with 42 signups broken down by day.">
  <img src="docs/readme/routine.webp" width="246" alt="A weekday routine that delivers a summary of open launch tasks at 9 AM.">
</p>

<sub>Scenes from the Orbit interface with sample data and scripted responses. Import is in beta. Review routines before importing because they can arrive active. Credentials stay behind.</sub>

> [!TIP]
> **Want to try this later?** Star Orbit at the top of this page to find it again. If you have a workflow we should test, [describe it in Discussions](https://github.com/orbitteam-io/Orbit/discussions).

## Run Orbit

**Orbit Cloud** · [Request an invitation](https://orbitteam.io/#invite) or [sign in](https://app.orbitteam.io/login). Cloud includes a workspace computer, updates and backups. [Compare plans and storage](https://orbitteam.io/#pricing).

**Self-host** · Follow the [installation guide](SELF_HOSTING.md) for Docker, domains, upgrades and backups. For the guided installer on Linux, [review the script](install.sh) before running it.

```sh
curl -fsSL https://orbitteam.io/install | sh
```

**Develop locally** · Use Bun **1.4.4** and a dedicated PostgreSQL **15+** database with pgvector available.

```sh
git clone https://github.com/orbitteam-io/Orbit.git
cd Orbit
bun install
cp .env.example .env
```

Set `DATABASE_URL` and `ORBIT_SECRET` in `.env`. Generate a fresh secret with `openssl rand -base64 48`. Then run `bun run dev` and open [localhost:5173](http://localhost:5173). The first account owns the instance.

**Connect your AI** · Add a provider under **Settings → API keys** or use a supported plan on a connected computer. Provider costs are separate. Set an agent budget and review its permissions before connecting sensitive tools.

<details>
<summary><strong>Can I give a researcher and a developer different tools?</strong></summary>

Yes. Choose a model, owner and monthly budget for each agent. Give the researcher read access to the sources they need. Connect the developer to a repository or a computer for code and tests. Check each agent’s tool permissions, connector scopes and standing approvals. The [audit trail](docs/adr/0015-tool-gateway-and-approvals.md) helps you trace tool use.

</details>

## Inside Orbit

Orbit runs on Bun, Hono and PostgreSQL with pgvector. Follow a single request from a mention to a tool call.

```mermaid
flowchart LR
    A[Channel message] --> B[Agent routing]
    B --> C[Agent run]
    C --> D[Model gateway]
    D -->|Tool request| E{Tool policy}
    E -->|Review required| F[Human review]
    F -->|Approved| G[Execute]
    E -->|Permitted| G
    E -->|Denied| H[Stop]
    F -->|Declined| H
```

| Question | Start reading |
| --- | --- |
| Who answers a message with no mention? | [Routing](docs/adr/0013-router.md). Routing selects candidates and grants no permissions. |
| Where does a model call count against a budget? | [Model gateway](packages/engine/src/gateway.ts) and [budget reservations](docs/adr/0012-budget-reservation-and-usage.md). |
| How does an agent remember a correction? | [Memory and evidence](docs/adr/0167-memory-that-proves-itself.md). |
| What can run on my computer? | [Connected browsers](docs/adr/0133-agent-browsers-on-google-chrome.md) and the [self-hosting guide](SELF_HOSTING.md). |

[Web](apps/web) · [Desktop](apps/desktop) · [Android on Google Play](https://play.google.com/store/apps/details?id=com.cyryxlabs.orbit.app) · [Extension](apps/extension) · [Server](apps/server) · [Engine](packages/engine) · [All architecture decisions](docs/adr)

## Join the project

- **Build** · Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Contributor License Agreement](CLA.md) before opening a pull request.
- **Report** · [Open an issue](https://github.com/orbitteam-io/Orbit/issues) for bugs. Report vulnerabilities privately through [SECURITY.md](SECURITY.md).
- **Get help** · [Support](SUPPORT.md) · [Code of Conduct](CODE_OF_CONDUCT.md) · [Releases](https://github.com/orbitteam-io/Orbit/releases).

Orbit is **source available** under the [PolyForm Noncommercial License 1.0.0](LICENSE). Personal and other qualifying noncommercial use is free. Business use requires a [commercial license](COMMERCIAL.md), included with Orbit Cloud. See [trademarks](TRADEMARKS.md) and [third-party notices](THIRD_PARTY_NOTICES.md).

<a href="https://orbitteam.io/">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: light)" srcset="docs/readme/next-light-still.svg">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/readme/next-dark-still.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/readme/next-light.svg">
    <img src="docs/readme/next-dark.svg" width="100%" alt="Kepler asks what you would delegate. Start with one task you did twice this week.">
  </picture>
</a>
