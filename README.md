<p align="center">
  <img src="assets/logo.svg" alt="Terressamation logo" width="104" height="104" />
</p>

<h1 align="center">Terressamation</h1>

<p align="center">
  <strong>Free AI automations, right in your browser.</strong><br />
  A free n8n alternative made by AI, for free AI automations.<br />
  No account. No install. No cloud.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-181914?style=flat-square" alt="License: MIT" /></a>
  <a href="CHANGELOG.md"><img src="https://img.shields.io/badge/version-1.10.0-0f9d7a?style=flat-square" alt="Version 1.10.0" /></a>
  <a href="https://caydenwolfe.github.io/terressamation/"><img src="https://img.shields.io/badge/browser_edition-live-d6fb5a?style=flat-square&labelColor=181914" alt="Browser edition is live" /></a>
  <a href="package.json"><img src="https://img.shields.io/badge/node-%E2%89%A520.19-0f9d7a?style=flat-square" alt="Node.js 20.19 or newer" /></a>
  <a href="mailto:kidder797@gmail.com?subject=Terressamation%20sponsorship"><img src="https://img.shields.io/badge/sponsorship-contact-ff6b45?style=flat-square" alt="Contact for sponsorship" /></a>
  <a href="#made-by-ai"><img src="https://img.shields.io/badge/made_by-AI-6558f5?style=flat-square" alt="Made by AI" /></a>
</p>

<h3 align="center">
  <a href="https://caydenwolfe.github.io/terressamation/">▶ Open Terressamation in your browser →</a>
</h3>

<p align="center">
  <img src="assets/banner.png" alt="Terressamation — Free AI automations. No account. No cloud." width="100%" />
</p>

**Terressamation** is a free studio for building and running AI automations on a visual canvas. Open the website and the studio is there: pick a template, edit it, click **Run**, and read every step's output. It is a **free n8n alternative made by AI**, built for **free AI automations**: no account, no seat limits, no paywalled run history, and no paid tier.

- **Website (browser edition):** <https://caydenwolfe.github.io/terressamation/>
- **Usage guide:** [`docs/USAGE.md`](docs/USAGE.md), with [guided tutorial walkthroughs](docs/USAGE.md#guided-tutorials)

![Terressamation browser edition](screenshots/web-edition-home.png)

## Try it in 30 seconds

1. Open <https://caydenwolfe.github.io/terressamation/> in any modern browser.
2. Click **Templates**, pick a start-here **Tutorial** tour or a blueprint such as **Review Responder**, and click **Use template**.
3. Click **Run**. Demo AI fills the steps, and the run panel shows each step's input, output, and timing.

No download, no account, and no API key. Workflows, runs, variables, folders, custom API nodes, saved provider keys, API keys, local form and chat replies, and schedule state stay in your browser on this device. **Your work stays yours:** none of your personal work data is shared — workflows, prompts, runs, saved provider keys, API keys, form replies, and chat messages are never sent to GitHub or any Terressamation server. Only workflow steps that call outside APIs send data to those APIs. The browser edition uses no cookies for work data. Read [docs/PRIVACY.md](docs/PRIVACY.md) for the full statement.

## Why Terressamation

- **Free and open source (MIT).** No open-core paywall and no license key. Every feature in this repository is available to everyone.
- **An n8n alternative without the bill.** Covers the core workflow loop: visual canvas, branches, expressions, retries, sub-workflows, webhooks, cron and timezone schedules, forms, chat, version history with visual compare, builder checks, and a REST API, under a plain MIT license instead of a fair-code license.
- **Works in the browser.** The published site is the real studio, not a landing page. The workflow engine and Demo AI run in your browser, so there is nothing to install to start automating.
- **Folders, downloads, and custom nodes.** Group saved workflows in folders you can rename, move workflows between folders, download any workflow as JSON, and build your own nodes for any HTTP API on the **Custom API** page. Saved workflows, folders, and custom nodes stay in this browser's local storage on this device. Cookies are not used for work data: they are too small (about 4 KB), travel with every request, and would not hide data from other users of the same browser. See [docs/USAGE.md](docs/USAGE.md#privacy-cookies-and-shared-computers) and [docs/PRIVACY.md](docs/PRIVACY.md).
- **Local demo without a server.** The browser edition has local versions of saved provider keys and connections, API keys with `read` / `run` / `write` scopes, optional expiry, and a **Try it locally** API console, a local webhook tester, local form and chat pages, and cron or daily schedules that run while the site is open in a tab. Saved data stays in this browser on this device and is never uploaded; open **Connections** to see the local-only notice and manage provider connections, or **Developers** for REST API keys. External webhook URLs, public form or chat links for other people, always-on schedules, and REST API keys for outside apps need the server edition.
- **Documentation tab and node guide.** The site has a **Documentation** tab with a searchable reference for every node, how each node works in code, local demo steps, privacy, setup links, and the OpenAPI spec. The same node reference lives in [docs/NODES.md](docs/NODES.md), every service setup step is in [docs/CONNECTIONS.md](docs/CONNECTIONS.md), the REST API and [OpenAPI specification](https://caydenwolfe.github.io/terressamation/openapi.yaml) are documented in [docs/API.md](docs/API.md), and the workflow CLI is in [docs/CLI.md](docs/CLI.md).
- **Sponsors tab.** The hamburger menu has a dedicated **Sponsors** page (`#/sponsors`) with sponsor slots, suggested support levels, what sponsorship pays for, what it never buys (no access to user data, no tracking, no paywall), and an email contact button. No payment is taken on the website.
- **Legal and accessibility pages.** Plain-language **Privacy**, **Terms**, **Cookies**, **Accessibility**, and **Licenses** pages are linked in the hamburger menu and in public form and chat footers. The site aims for WCAG 2.2 AA: skip link, keyboard access, visible focus, route titles, focus handling, reduced motion support, and labelled forms. Read the [Accessibility Statement](docs/ACCESSIBILITY.md).
- **Security hardening.** Expressions run in a safe interpreter with no arbitrary JavaScript. Outbound requests block cloud metadata and private networks by default, webhooks can require a header token, Basic auth, or an HMAC-SHA256 signature over the raw body, REST API keys can be limited by scope and expiry, exports scrub secrets where detectable, public trigger errors are generic, the dev server binds localhost and blocks `.data`, and the server sends frame, origin, and transport headers. App integration tokens, passwords, basic-auth usernames, and other credential fields are masked in the Inspector and removed from Terressamation and n8n exports, including look-alike secret names, Slack and Discord webhook URLs in text, URL credentials in free text, and literal secret query values in n8n HTTP Request exports. The Builder and Studio workflow card downloads scan the file first and ask for confirmation when free text still looks like a secret. See [SECURITY.md](SECURITY.md).
- **AI without a bill to start.** Demo AI works offline and needs no key. The browser edition can also save your own Ollama or OpenAI-compatible connection in this browser when the provider allows browser calls. The server edition adds always-on local Ollama, OpenAI-compatible endpoints, AI Horde, and encrypted connections.
- **Optional server edition.** The same repository includes a Node.js server for public webhooks, hosted forms and chat pages, always-on scheduled runs, encrypted saved connections, scoped API keys with optional expiry for outside apps, and a shared access key.
- **Phone ready.** Responsive studio and builder layouts, a web app manifest, and a Home Screen web clip for iPhone and iPad.
- **Faster, safer builder tools.** Multi-select steps with Shift/Ctrl/Cmd-click or Shift-drag, copy/cut/paste/duplicate with `Ctrl/⌘+C/X/V/D`, and a **Templates** drawer that adds a template's steps to the current workflow. **Checks** flags missing triggers, missing or clashing public paths, missing required fields, disconnected or dead-end steps, and likely secrets; publishing a draft with errors asks for confirmation first. Compare a saved version with the current workflow before restoring, and review a summary preview of an imported file before anything is created. In Inspector text fields, expression suggestions open inside `{{ ... }}` (or with `Ctrl/⌘+Space`), and a **Live preview** shows the result with sample data using the same safe interpreter as runs.
- **Run links, new nodes, and data views.** Opening a run updates the URL so `/executions/<id>` works on refresh and can be copied with **Copy link**. Live workflow cards show one-click **Open form**, **Open chat**, and **Test webhook** links. New core nodes cover **Stop and Error**, **GraphQL Request** (with the same outbound guard as HTTP Request), and **Markdown** (safe Markdown to HTML and HTML to Markdown). Step output can be viewed as JSON, a table, or an inferred schema tree. Use **Retention** on the Runs page to keep the last 10–5,000 runs (default 500) and delete runs older than a chosen number of days in either edition. Set an optional **Workflow timeout** (1–600 seconds) to stop long runs across waits, retries, network calls, and sub-workflows. A workflow CLI test runner runs exported workflows and cases files offline against the same engine; see [docs/CLI.md](docs/CLI.md).
- **Connections, safety, and operations (v1.10.0).** **Connections** now lists your local API key metadata (name, prefix, scopes, created, last used, expiry, status) without ever showing a full key, and keeps browser-edition data in this browser only. Public form, chat, and webhook links can expire, stop after a set number of accepted submissions, or be revoked and rotated to a new path from the trigger card; outbound allow/deny lists add host policy on top of the SSRF guard. The builder adds tag editing and filtering, **Insert data** expression pills, selective version restore, canvas **Sticky Notes**, a **Test cases** panel that runs cases JSON against the saved workflow, and **Pin output** so manual tests can mock a step while live triggers and REST API v1 runs ignore it. A **Webhook log** page records recent attempts with redacted details and one-click replay, and an append-only **Audit log** records security-relevant actions locally without secrets. AI nodes can fetch available models from their connection. Workflows gain a locale for localized dates and numbers. A warm **dark theme** is optional from the sidebar. New **XML** and **HTML** nodes and `$if`, `$max`, and `$min` expression helpers round out the node and expression set. Server operators can opt into structured JSON logs with request IDs, and the outbound guard stays on by default.
- **Inspectable by default.** Every run shows each step's input, output, timing, logs, and error. Export and import use plain JSON.

## Browser edition vs server edition

| | **Browser edition** (the website) | **Server edition** (optional, self-hosted) |
| --- | --- | --- |
| Install | Nothing. Open the URL. | Node.js 20.19+ or Docker Compose |
| AI | Demo AI, free and offline; local demo connections for Ollama and OpenAI-compatible endpoints when the browser allows | Demo AI, Ollama, OpenAI-compatible, AI Horde |
| Visual builder, multi-select and clipboard, templates drawer, guided tutorials and ready templates, expressions | Yes | Yes |
| Runs, step inspector (JSON / Table / Schema), retry, deep links, history, retention controls | Yes | Yes |
| Version history, visual compare, and restore | Yes | Yes |
| Checks linter, import preview, OpenAPI spec | Yes | Yes |
| Variables and import / export | Yes | Yes |
| Folders, workflow download, custom API nodes | Yes, in this browser's local storage | Yes, in your data folder |
| Documentation tab and node guide | Yes, including the full node reference | Yes |
| Where data lives | This browser's local storage (no cookies for work data) | Your data folder (`./.data` or `/data`) |
| Webhooks, forms and chat | Local demo: webhook tester and local form/chat pages on this device only; optional link expiry, revocation, link rotation, and submission caps | Public URLs while the workflow is Live; optional link expiry, revocation, link rotation, and submission caps |
| Webhook and audit logs | Local-only in this browser | Stored in your server data folder; studio access needed |
| Scheduled runs | Local demo while this site is open in a tab; cron expressions and workflow timezone supported | Always on while the server runs; cron expressions and workflow timezone supported |
| Saved connections and provider keys | Local demo, kept in this browser only | Encrypted at rest on your server |
| REST API keys (`/api/v1`) | Local demo keys with `read` / `run` / `write` scopes, optional expiry, and a **Try it locally** console in this browser | Yes, scoped keys with optional expiry for outside apps and scripts |
| Studio access key | Not needed | Yes, in production |

Both editions run the same code. Import and export files move workflows between them.

### Hosting and GitHub Pages limits

The browser edition is static files on GitHub Pages (free plan, public repository). GitHub's [Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) list a 1 GB published site limit, a recommended repository size under 1 GB, a soft bandwidth limit of 100 GB per month, a soft limit of 10 builds per hour from a branch, a 10-minute deployment timeout, and possible HTTP 429 rate limiting. GitHub Pages is not allowed for commercial transactions, e-commerce, or SaaS.

This project keeps the site tiny: the whole `docs/` folder (built studio plus guides) is about 2.6 MB, there is no analytics or third-party script, and there is no GitHub Actions Pages workflow. Nothing from your browser is written to GitHub servers or to the `terressamation` repository. Only normal page loads reach GitHub Pages, like any website. See [docs/PRIVACY.md](docs/PRIVACY.md#github-pages-limits) for details and for running the server edition if you want zero GitHub hosting.

## Screenshots

| Browser edition home | Builder and run complete |
| --- | --- |
| ![Browser edition home](screenshots/web-edition-home.png) | ![Run complete in the browser edition](screenshots/web-edition-run.png) |

| Templates | Runs | Connections |
| --- | --- | --- |
| ![Templates gallery](screenshots/templates.png) | ![Run history](screenshots/executions.png) | ![Connections](screenshots/connections.png) |

| Builder | Run inspector | Inspector |
| --- | --- | --- |
| ![Workflow builder](screenshots/builder.png) | ![Run panel](screenshots/run-panel.png) | ![Node inspector](screenshots/inspector.png) |

| iPhone home + web clip tip | Mobile builder |
| --- | --- |
| ![Terressamation on iPhone with the Add to Home Screen tip](screenshots/mobile-home.png) | ![Terressamation builder on a phone](screenshots/mobile-builder.png) |

More views are in [`screenshots/`](screenshots).

## What is included

### Preset workflows

Twelve editable, runnable blueprints. Every one runs right away with Demo AI.

| Category | Presets |
| --- | --- |
| **Sales** | AI Lead Qualifier |
| **Support** | Support Ticket Triage, Feedback Intake, Chat Concierge, Review Responder |
| **Research** | Daily Signal |
| **Marketing** | Content Repurposer |
| **Finance** | Invoice Approver |
| **Productivity** | Meeting Follow-up |
| **Hiring** | Applicant Screener |
| **Engineering** | Bug Report Triage |
| **Operations** | Contract Reviewer |

### Node library

431 node types: 79 built-in nodes over six categories and 352 app integration nodes, plus your own custom API nodes under **Actions**. Every node processes a list of items, like n8n. App integration tokens, passwords, and other credential fields are masked in the Inspector and removed from exports. Built-in logic and core nodes include **IF**, **Filter**, **Switch**, **Lookup Table**, **Time Window**, **Top per Group**, **First Value**, **Random Picker**, **Unit Converter**, **Date Difference**, **Time Zone Convert**, **Find Details**, **Price & Split**, **Recipe Scaler**, **Tidy Text**, **Text Stats**, **Count Repeats**, **GraphQL Request**, **Markdown**, **XML**, **HTML**, **Sticky Note**, and **Stop and Error**.

| Category | Nodes |
| --- | --- |
| **Triggers** | Manual Trigger, Webhook Trigger (open, header token, Basic auth, or HMAC-SHA256 signature), Schedule Trigger, Form Trigger, Chat Trigger |
| **AI** | AI Agent, AI Summarizer, AI Classifier, AI Extract, AI Sentiment, AI Translate |
| **Logic** | IF, Filter, Switch, Do Nothing, Random Chance, Check for Errors, Compare Lists, Wait Until Time, Lookup Table, Time Window, Top per Group, First Value, Random Picker |
| **Data** | Split Out, Aggregate, Limit, Sort, Remove Duplicates, JSON, CSV, XML, HTML |
| **Core** | HTTP Request, GraphQL Request, Markdown, Edit Fields, Code, Merge, Wait, Date & Time, Unit Converter, Date Difference, Time Zone Convert, Find Details, Price & Split, Recipe Scaler, Tidy Text, Text Stats, Count Repeats, Crypto, Sub-workflow, Respond to Webhook, Stop and Error, Sticky Note |
| **Actions** | Slack, Discord, plus 352 app and integration nodes (see below) |

Branches use named outputs (`true` / `false`, `kept` / `discarded`, `case1`–`case3` / `no match`). Merge joins two inputs. Code runs JavaScript with `$input.all()`, `$json`, `$itemIndex`, `$now`, top-level `await`, and captured `console.log`.

### App and integration nodes

Each `app.*` node has an **Operation** picker and shows only the settings for that operation. Enter a token in the node settings, or pick a saved HTTP header connection (browser local demo or server edition). Exports scrub secret-named and look-alike fields, sensitive header and query rows, Slack and Discord webhook URLs in any text, URL credentials, and literal `key=value` secrets outside Code steps. Before download, Builder exports and Studio workflow card downloads scan the file for likely secrets in free-text fields and ask for confirmation when they find any. Review exports before sharing them.

| Service | Example operations | How it connects |
| --- | --- | --- |
| **Google Calendar** | List calendars, list / create / update / delete events, check free/busy | Google OAuth access token |
| **iCloud Calendar** | List events, create, update, delete | Apple ID + app-specific password (CalDAV) |
| **Gmail** | Send email, list messages, get message | Google OAuth access token |
| **Google Sheets** | Read range, append row, update range, clear range | Google OAuth access token |
| **Google Drive** | List files, get file, create folder, delete file | Google OAuth access token |
| **Google Tasks** | List tasks, create task, complete task | Google OAuth access token |
| **Google Contacts** | List contacts, create contact | Google OAuth access token |
| **Microsoft Outlook** | List messages, send email, list / create calendar events | Microsoft Graph token |
| **Microsoft Teams** | List teams, send channel message | Microsoft Graph token |
| **Notion** | Search, query database, create page, get page, append block | Notion integration token |
| **Airtable** | List, create, update, delete records | Airtable personal access token |
| **Trello** | List boards and cards, create card, move card, comment | API key + token |
| **Asana** | List workspaces, projects, tasks; create and complete tasks | Asana personal access token |
| **ClickUp** | List, create, update tasks; comment | ClickUp personal token |
| **GitHub** | Get repo, list / create issues, comment, list pull requests | GitHub token |
| **GitLab** | List projects, list / create issues, list merge requests | GitLab access token |
| **Linear** | List issues, create issue (GraphQL) | Linear API key |
| **Jira** | Search issues (JQL), create issue, add comment | Atlassian email + API token |
| **Stripe** | List customers, create customer, list charges, create payment intent, list invoices | Stripe secret key |
| **Shopify** | List orders, get order, list products, create product | Admin API access token |
| **HubSpot** | List / create / update contacts, create deal | HubSpot private app token |
| **Salesforce** | SOQL query, get / create / update record | Salesforce access token |
| **Zendesk** | List tickets, create ticket, update ticket | Agent email + API token |
| **Telegram** | Send message, send photo, get updates | Bot token |
| **Twilio** | Send SMS, list messages | Account SID + auth token |
| **WhatsApp Business** | Send message | Meta WhatsApp Cloud API token |
| **Dropbox** | List folder, create folder, get file or folder info | Dropbox access token |
| **Zoom** | List, create, get, delete meetings | Zoom access token |
| **Calendly** | Get current user, list scheduled events, list invitees | Calendly personal access token |
| **Open-Meteo Weather** | Current weather, hourly forecast | No key needed |
| **Hacker News** | Top story IDs, get story or comment | No key needed |

Integration nodes call the service API from wherever the workflow runs. In the browser edition that is your browser, so the service must allow cross-origin requests (CORS). Any token you paste or connection you save stays in this browser's local storage and goes only to the service you configured. Do not use production keys in the browser edition; for encrypted secrets, use the server edition and a saved connection, or pass an OAuth token with an expression.

Need a key, token, or scope? See **[docs/CONNECTIONS.md](docs/CONNECTIONS.md)** for step-by-step setup for every service, including the iCloud Calendar app-specific password, Google and Microsoft OAuth scopes, token lifetimes, and how to build custom API nodes for your own HTTP APIs.

### Editor and runtime

- **Visual builder:** click-to-add or drag-and-drop, typed ports, loop and duplicate-link prevention, undo/redo, autosave, minimap, fit-to-view, node search (`N` / `/`), and a shortcuts panel (`?`). Shift/Ctrl/Cmd-click or Shift-drag selects several nodes; `Ctrl/⌘+C/X/V/D` copy, cut, paste, and duplicate selected steps in one undo step, and **Delete** removes the selection.
- **Templates drawer:** open **Templates** from the node library or canvas, search templates, and click **Insert template** to add its steps and connections to the current workflow. Nothing is replaced, the insert is one undo step, and the inserted steps are selected. The **Tutorial** category holds two start-here tours that use sticky notes and simple no-code steps to explain the Studio.
- **Checks and publish preflight:** the **Checks** button counts errors, warnings, and notes for empty workflows, missing or disabled triggers, missing or duplicate public paths (including Live path clashes with other workflows), missing required fields, disconnected or dead-end steps, and likely secrets in ordinary fields. Copy the report, or fix issues before going Live; publishing a draft with errors asks for confirmation with **Cancel** or **Publish anyway**.
- **Step testing and data views:** run the whole workflow or inspect any step's input, output, logs, and timing. Inspect input, output, and final results as **JSON**, **Table**, or **Schema** tabs in the Inspector, run panel, and run detail modal. Skipped and failed nodes are marked on the canvas.
- **Reliability:** per-node **retry on fail**, per-node **continue on error**, a separate **Error output** branch that sends failed items to their own path with an `error` field, workflow error mode, and an error workflow setting.
- **Version history, compare, and restore:** every meaningful save snapshots the previous version. Click **Compare** next to a version to see a visual diff of details, settings, steps, field changes, and connections against the current workflow; secret-looking values are hidden. Restore replaces the whole version and asks for confirmation first, or restore individual details, node fields, notes, and steps from the diff.
- **Import preview:** importing a Terressamation or n8n JSON file shows a summary preview first (source, file name, workflow name, step/connection/trigger counts, warnings, and skipped items). Files with Code steps keep the explicit trust confirmation. Nothing is created until you confirm; files over 2 MB are rejected.
- **Run links and Try-it links:** opening a run updates the address to `/executions/<id>` (browser edition: `#/executions/<id>`), so the link can be refreshed, shared, or copied with **Copy link** on the same browser or server. Live workflow cards show **Open form**, **Open chat**, and **Test webhook** links for active triggers with paths.
- **Cron and timezone schedules:** the Schedule Trigger supports minutes, hours, daily at a 24h time, or custom cron (5 fields, or 6 with leading seconds; lists, ranges, steps, and month/weekday names). Set an IANA **Timezone** in workflow settings to apply to daily and cron runs; blank uses server/browser local time, and daylight saving changes are handled safely.
- **New core nodes:** **Stop and Error** stops a run with an expression-aware error message; **GraphQL Request** sends queries and variables with headers, an optional saved Header auth connection, a timeout, and the shared outbound guard; **Markdown** converts Markdown to safe HTML or HTML to Markdown, escaping raw HTML and dropping unsafe links and script/style blocks.
- **CLI workflow runner:** `npm run workflow -- run my-workflow.json --offline` runs exported Terressamation or n8n workflows locally; `test` runs cases files with input and output assertions. See [docs/CLI.md](docs/CLI.md).
- **Expression helpers:** `{{ $json.email }}`, `{{ $node["Read the lead"].json.data.name }}`, `{{ $now }}`, `{{ $today }}`, `{{ $itemIndex }}`, `{{ $workflow.name }}`, `{{ $execution.id }}`, and `{{ $vars.COMPANY_NAME }}` work anywhere. Text and textarea fields in the Inspector suggest built-in roots, workspace variables, and step names inside `{{ ... }}`; use Arrow keys and Enter/Tab to accept, Escape to close, or `Ctrl/⌘+Space` to open suggestions anywhere. A **Live preview** under the field evaluates expressions with sample data using the safe interpreter and shows syntax or evaluation errors.
- **Run retention:** open **Retention** on the Runs page to set **Keep last** runs (10–5,000; default 500) and **Delete runs older than** Forever or 1–3,650 days. Saving removes matching runs immediately, and new runs follow the policy. In the browser edition the setting and cleanup stay local; on the server the policy is saved in `retention.json`.
- **In-app Guide:** a built-in handbook with a quick start, node library, and an honest n8n feature comparison.

### Expressions

Any text field can use `{{ ... }}` expressions. A field that is exactly one expression keeps its type (number, object, array, boolean). Mixed text becomes a string.

| Expression | Value |
| --- | --- |
| `{{ $json.email }}` | Field from the current item |
| `{{ $json.data.amount }}` | Nested field |
| `{{ $node["Read the lead"].json.data.name }}` | First output item of an earlier node |
| `{{ $now }}` | Current ISO timestamp |
| `{{ $vars.COMPANY_NAME }}` | Instance variable from the Variables page |

Example: `Write a reply to {{ $json.data.name }} about {{ $json.data.need }}.`

Expressions use a safe interpreter. They support lookups, literals, operators, and pure string, array, and number helpers. They cannot run arbitrary JavaScript and cannot reach `process`, `globalThis`, `fetch`, `localStorage`, or `constructor`. Code nodes are separate: they run trusted JavaScript and are not sandboxed. Imported workflows with Code steps ask for confirmation first.

## AI providers

| Provider | Where | Cost / key | Notes |
| --- | --- | --- | --- |
| **Demo AI** | Browser and server | Free, offline, no key | Deterministic drafts built for the templates and tests. Not a real language model and makes no network calls. |
| **Ollama** | Browser local demo and server | Free on your machine, no key | Default URL `http://127.0.0.1:11434`. Run `ollama pull gemma4:e2b` (or set another model in the node). In the browser edition, the browser may block `http://localhost` calls from an HTTPS page. |
| **OpenAI-compatible API** | Browser local demo and server | Your provider's key | Add a connection on **Connections**, or set `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` on the server. In the browser edition the endpoint must allow cross-origin calls. |
| **AI Horde** | Server edition | Free community, no key | Uses `https://oai.aihorde.net/v1`. Prompts are processed by volunteers; do not send confidential data. |

Terressamation has no paid tier. In the browser edition, saved connections and local API keys stay in this browser only: connection secrets are masked in the app and left out of exports, and API keys are kept only as SHA-256 hashes. They are not passcode-encrypted in the browser edition, so do not use production keys there. In the server edition, saved connections are encrypted at rest with AES-256-GCM and stripped from exports.

## iPhone Home Screen web clip

Open <https://caydenwolfe.github.io/terressamation/> in **Safari** on iPhone or iPad, tap **Share**, then **Add to Home Screen**, then **Add**. The new **Terressamation** icon opens the studio full screen like an app, with its own icon.

The studio also shows a small tip with these steps on iPhone and iPad, and the tip stays hidden after you dismiss it or open the installed web clip. On Android, choose **Install app** or **Add to Home screen** in Chrome. A web clip needs a network connection to load, and workflows and runs stay saved in that browser's local storage. See the [usage guide](docs/USAGE.md#7-iphone-and-ipad-home-screen-web-clip) for details.

## Made by AI

Terressamation is made by AI. The Freebuff coding agent wrote the code, tests, docs, and artwork with human direction and review. Every release passes the same automated self-check: typecheck, unit and API tests, a production build, and a production-server smoke test.

The goal is a **free n8n alternative** for **free AI automations**: start in the browser with Demo AI, run models locally with Ollama on your own machine, or connect any OpenAI-compatible endpoint when you want more power. There is no paid tier and no license key.

## Sponsors

**Terressamation is open to sponsors.** The project has no paid tier and no open-core paywall. Sponsors pay for the time it takes to keep it that way.

- **Sponsors page:** open the **Sponsors** tab in the hamburger menu, or go to <https://caydenwolfe.github.io/terressamation/#/sponsors>. It shows the sponsor board, suggested support levels (Supporter, Builder, Partner), how sponsorship works, and what it never buys.
- **Contact for sponsorship:** [kidder797@gmail.com](mailto:kidder797@gmail.com?subject=Terressamation%20sponsorship) — the **Contact for sponsorship** button on the Sponsors page, in the studio, and the badges above open an email to this address. No payment is taken on the website.
- The repository includes [`.github/FUNDING.yml`](.github/FUNDING.yml), so GitHub shows a **Sponsor** button on the repo that points to the same email.
- The Sponsors page and the Studio home page show three sponsor slots. Add your logo and link in [`src/lib/sponsors.ts`](src/lib/sponsors.ts); sponsor links are limited to `http://` and `https://`. Sponsors never change what stays free: no sponsored features, no ads, no tracking, and no access to user data.

## Development and checks

For contributors who want to run or change the code:

```bash
npm ci
npm run dev       # studio + API on http://127.0.0.1:3000 (development, open on your machine)
npm run check     # typecheck, tests, production build, smoke test
npm run build:web # rebuild the browser edition into docs/ for GitHub Pages
```

The dev server binds `127.0.0.1` by default and blocks `.data`, `.env*`, and key files. Set `TERRESSAMATION_DEV_HOST=0.0.0.0` only for deliberate LAN or preview access. CI runs the self-check, `npm audit --omit=dev`, and a web build check, and Dependabot watches npm and GitHub Actions updates. Local Ollama and LAN endpoints need `TERRESSAMATION_ALLOW_PRIVATE_NETWORK=1` on the server; behind a reverse proxy, set `TERRESSAMATION_TRUST_PROXY`.

The browser edition is a static build of the same React studio. It swaps the Express API for an in-browser backend (`src/lib/browser/`) that runs the workflow engine and Demo AI, and saves data in local storage. The server edition keeps all features and adds the server-only ones listed above.

```text
shared/                 Shared TypeScript contracts, node catalog, templates
server/                 Express API, workflow engine, AI clients, scheduler, store
src/                    React 19 + Vite UI
  lib/browser/          Browser edition backend, local store, crypto stand-in
  pages/                Studio, Templates, Runs, Connections, Variables, Developers, Custom API, Guide, Documentation, Sponsors, Legal, Webhook tester, public form and chat
  builder/              Canvas, nodes, palette, inspector, run panel
docs/                   Browser edition build (GitHub Pages) + privacy, node, service setup, feature, API, CLI, architecture, and usage guides
scripts/                Self-check, production smoke test, dev/build helpers, and the workflow CLI runner
assets/                 Repository logo, banner, and social preview image
tests/                  Vitest suites for engine, AI, API, store, browser edition, templates
```

- [Privacy Policy](docs/PRIVACY.md)
- [Terms of Use](docs/TERMS.md)
- [Cookie Policy](docs/COOKIE_POLICY.md)
- [Accessibility Statement](docs/ACCESSIBILITY.md)
- [Licenses and third-party notices](docs/LICENSES.md)
- [Security policy](SECURITY.md)
- [Usage guide](docs/USAGE.md)
- [Node reference](docs/NODES.md)
- [Service setup guide](docs/CONNECTIONS.md)
- [Feature map](docs/FEATURES.md)
- [Architecture](docs/ARCHITECTURE.md)
- [API reference](docs/API.md)
- [OpenAPI specification](https://caydenwolfe.github.io/terressamation/openapi.yaml)
- [Workflow CLI test runner](docs/CLI.md)
- [Roadmap](docs/ROADMAP.md)
- [Changelog](CHANGELOG.md)
- In-app **Documentation** tab: <https://caydenwolfe.github.io/terressamation/#/documentation>

## Limitations

- The browser edition keeps data in one browser profile and one device, and anyone using that same profile can read it. Local storage is shared across pages under the same GitHub Pages account origin (`https://<account>.github.io`), so another page on the same account could read it. Browser local demo webhooks, forms, chat, schedules, saved connections, and API keys work only in this browser; schedules run only while the site is open in a tab. External webhook URLs, public links for other people, always-on schedules, encrypted connections, and REST API keys for outside apps need the server edition.
- The server edition is single-user: one shared studio access key, with no user accounts, roles, SSO, or audit log.
- JSON files and one Node process: no queue mode or worker processes.
- Not all n8n integrations exist. Use HTTP Request with optional encrypted header auth on the server edition for anything not built in.
- Demo AI is deterministic and intentionally limited. Real generation needs Ollama, an OpenAI-compatible provider, or AI Horde on the server edition.
- Code nodes run JavaScript in-process and are not sandboxed. Only run workflows you wrote or reviewed. Expressions are sandboxed separately.
- Version history keeps full copies of earlier workflows, including old tokens or URLs typed in node fields, until overwritten, deleted, or cleared.
- n8n import/export is best-effort and is not validated against a live n8n instance.

See [`docs/FEATURES.md`](docs/FEATURES.md) for the complete status list and [`docs/ROADMAP.md`](docs/ROADMAP.md) for what comes next.

## Contributing

Contributions are welcome. Start with [`CONTRIBUTING.md`](CONTRIBUTING.md), follow the [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md), and run `npm run check` before opening a pull request. Security reports go through the private process in [`SECURITY.md`](SECURITY.md).

## License

MIT — see [LICENSE](LICENSE).

Made by AI with Freebuff. Open to sponsors: [Contact for sponsorship](mailto:kidder797@gmail.com?subject=Terressamation%20sponsorship).
