# Terressamation feature map

This page compares Terressamation with the feature set of a self-hosted n8n installation, then lists ideas that go beyond n8n. It is a status report, not marketing: **Shipped** means the feature exists in this repository today, **Partial** means a useful subset exists, and **Planned** means it is not built yet.

Last reviewed: January 2027. n8n moves quickly; its paid-tier boundaries and newest features should be checked against its current docs and pricing.

Legend: **S** = Shipped, **P** = Partial, **N** = Not yet (planned).

## 1. Workflow editor

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Visual node canvas with drag, pan, zoom | S | Click or drag nodes from the library, connect typed handles, pan and zoom, minimap, fit-to-view |
| Branching and merging | S | IF, Filter, Switch outputs; Merge with append and combine-by-position |
| Add-node panel with search and categories | S | `N` toggles the library, `/` focuses search, aliases in the catalog |
| Undo / redo | S | 50-step in-browser history; autosave does not break undo |
| Copy / paste, duplicate nodes, multi-select | S | Shift/Ctrl/Cmd-click or Shift-drag to select several nodes; `Ctrl/⌘+C/X/V/D` copy, cut, paste, and duplicate; Delete removes the selection; in-memory clipboard; one undo step |
| Sticky notes / canvas annotations | S | Free-floating **Sticky Note** canvas cards (`core.note`) with text and yellow, pink, blue, or green colors. Notes never run, are ignored by Checks, and stay in the workflow JSON, versions, and exports (n8n import/export uses sticky notes). Per-node notes remain in the Inspector |
| Enable / disable a node | S | Inspector toggle; disabled nodes pass items through |
| Rename nodes and workflows | S | Inline in the builder top bar and inspector |
| Workflow description, tags, settings | S | Description, error mode, error workflow, workflow timeout (1–600 seconds), IANA workflow timezone, BCP 47 locale, and tag chips (up to 12) are editable in workflow settings; the Dashboard filters workflows by tag |
| Live / Draft publishing | S | Webhooks, forms, chat, and schedules accept traffic only while Live. Browser edition runs local demo triggers only in this browser; server edition runs public and always-on triggers |
| Autosave and save status | S | Debounced save with Saved / Saving / Unsaved / Failed status |
| Keyboard shortcuts and discoverable help | S | `?` opens the shortcut panel; `Ctrl/⌘+S`, `Ctrl/⌘+Enter`, `N`, `/`, undo/redo, delete, copy/cut/paste/duplicate selected steps |
| Execution markers on the canvas | S | Success, error, skipped, and running states |
| Minimap and zoom controls | S | Pannable, zoomable minimap with node colors by category |
| JSON import with validation and preview | S | Every import shows a summary preview before anything is created: source format, file name, workflow name, step/connection/trigger counts, warnings, and skipped items. Code steps keep explicit trust confirmation. Summary only, not a field-level diff |
| Import / export Terressamation JSON | S | Full graph, positions, configs, tags, settings |
| Import / export n8n JSON | P | Core-node mapping, branch/merge mapping, round-trip metadata; not tested against a live n8n |
| Export secret sanitization | S | Strips secret-named and look-alike keys (such as `authKey`, `clientKey`, and `passphrase`), every field the node catalog marks as secret (integration tokens, passwords, basic-auth usernames, API-key fields), credential ids, webhook auth tokens, sensitive header/query rows, Slack and Discord webhook URLs anywhere in text, URL usernames, passwords, and sensitive query values in free text, and literal `key=value` secrets in non-code text. Keeps expressions. n8n HTTP Request exports omit literal secret query values and keep expressions only. Before download, Builder exports and Studio workflow card downloads scan the sanitized file and ask for confirmation if free-text fields such as Code or prompts still look like they contain secrets. No Studio workflow download path skips the scan |
| Workflow templates in the editor | S | **Templates** drawer in the builder: search, step preview, and **Insert template** adds the template's steps and connections to the current workflow with one undo step; nothing is replaced |
| Workflow version history and restore | S | Local snapshots per workflow, restorable from the builder. **Compare** can restore single details, fields, step properties, or whole steps as well as replacing the full version |
| Git-based environments / source control | N | Planned; JSON export is Git-friendly today |
| Natural-language workflow builder | P | Studio prompt bar matches a task to a template; no LLM workflow generation |
| Workflow linter and publish preflight | S | **Checks** panel flags empty workflows, missing or disabled triggers, missing/duplicate public paths (including Live path clashes with other workflows), revoked public links, duplicate step names, invalid schedule, cron, or timezone settings, invalid Lookup Table JSON, missing required fields, orphan and dead-end steps, and likely secrets in ordinary fields; **Copy report**; publishing a draft with errors opens a preflight confirmation with Cancel or Publish anyway |

## 2. Nodes and integrations

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Prebuilt app integrations | S | 352 app integration nodes with operation pickers across messaging, email, CRM, commerce, finance, developer tools, data, AI, maps, weather, shipping, and business data; Slack and Discord incoming webhooks; HTTP Request for the long tail |
| Service setup guide | S | Step-by-step API key, OAuth scope, and app-specific password setup for all 352 app nodes, Slack, Discord, and custom APIs in [CONNECTIONS.md](CONNECTIONS.md) |
| Custom API nodes | S | Build your own node for any HTTP API: method, URL/headers/query/body templates, auth, custom fields, embedded definition in workflows |
| Node reference and Documentation tab | S | In-app **Documentation** tab at `#/documentation` with a searchable reference for every node, how each works in code, local demo steps, and privacy; same reference in [NODES.md](NODES.md) |
| Privacy statement | S | [PRIVACY.md](PRIVACY.md) and in-app notices: work data and keys stay in your browser in the browser edition and are never sent to GitHub or any Terressamation server; no cookies for work data |
| Large integration catalog | S | 431 node types in total (79 built-in and 352 app integrations). The goal is not to copy every n8n node; high-use integrations are added over time |
| Generic HTTP Request | S | Methods, headers, query, JSON/form/text bodies, timeout, encrypted header auth |
| Pagination, batching, response-format options | N | Planned |
| HTTP retry / error branching | S | Node-level retry on fail and a separate error output branch on every action step |
| Core logic nodes: IF, Filter, Switch, Do Nothing, Random Chance, Check for Errors, Compare Lists, Wait Until Time | S | 13 condition operators (equals, contains, comparisons, exists, regex, empty); branch, compare, sample, wait, and route items with no code |
| More logic nodes: Lookup Table, Time Window, Top per Group, First Value, Random Picker | S | Map values with a JSON lookup table and split matched and missing items; route by local time and weekday in a timezone; keep the top or bottom N items per group in original order; pick the first non-empty fallback value from up to three fields; pick random items with optional repeats and a repeatable seed. All run offline in both editions |
| Everyday helper nodes: Unit Converter, Date Difference, Time Zone Convert, Find Details, Price & Split, Recipe Scaler, Tidy Text, Text Stats, Count Repeats | S | Convert common cooking, travel, and home units; count days and weekdays between dates; show a time in another time zone; pull emails, phone numbers, links, amounts, and dates out of text; apply discount, tax, tip, and bill splits; scale recipe servings with fractions; tidy copied text and make URL slugs; count words, characters, sentences, paragraphs, and reading time; tally repeated values. All run offline in both editions |
| Core transform nodes: Edit Fields, Split Out, Aggregate, Limit, Sort, Remove Duplicates, JSON | S | Item-array model |
| Merge | S | Append and combine-by-position |
| Wait | P | Short pause up to 60 seconds, in-process; no resume-after |
| Code node | P | JavaScript only, once for all items or each item, top-level await, captured logs, in-process (not sandboxed) |
| Python code | N | Planned via a separate runner |
| Date & Time | S | Format tokens, add/subtract units, current time |
| Crypto | S | Hash, HMAC, UUID |
| CSV | S | Parse CSV text to items, stringify items to CSV |
| Sub-workflow | S | Call by exact name or ID, waits for result, depth limit 4 |
| Respond to Webhook | S | Custom status, headers, body for webhook and form requests |
| Stop and Error | S | Dedicated `core.stopError` node with an expression-aware error message; stops the run as an error, or passes items with an `error` field when Continue mode applies |
| No-Op / Wait for approval | N | Planned |
| File, XML, HTML, Markdown, GraphQL, database, SSH, FTP nodes | P | **Markdown** (`core.markdown`: safe Markdown to HTML and HTML to Markdown), **GraphQL Request** (`core.graphql`: endpoint, query, variables, headers, optional Header auth connection, timeout, outbound guard), **XML** (`core.xml`: parse XML to JSON and build XML from JSON; dependency-free, rejects DOCTYPE/ENTITY, 1 MB input cap), and **HTML** (`core.html`: extract text, title, or links without running scripts; skips javascript/data/vbscript link targets) are built in. File, database, SSH, and FTP nodes are still not built in; use HTTP Request or Code |
| Community nodes / plugin SDK | N | Planned; no third-party package installation from the UI |
| Custom node development kit | N | Catalog and engine are in-repo TypeScript; no published SDK |

## 3. Triggers

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Manual trigger | S | Sample payload, Run button, API runs |
| Webhook trigger | S | `ANY`/GET/POST/PUT/PATCH/DELETE, sample body, CORS (preflight also allows the configured custom auth and signature header names), optional link expiry (HTTP 410), manual revocation (HTTP 410), link rotation (new random path; old links 404), and submission cap (HTTP 429) with persisted per-trigger counters; Live only. **Revoke link**, **Restore link**, and **Rotate link** are in the trigger card. Browser local demo: local webhook tester at `#/webhooks/<path>`; external `/api/webhooks/<path>` URLs need the server edition |
| Webhook auth | S | None, shared secret header, HTTP Basic (username and password), or HMAC-SHA256 signature of the raw body (`sha256=<hex>` or plain hex in a configurable header). Works in the local tester and on the server. No JWT, OAuth, timestamp tolerance, or replay protection |
| Webhook custom response | S | Via Respond to Webhook node |
| Webhook request log | S | **Webhook log** page (`/webhook-log`) keeps the last 200 attempts: accepted, not found, wrong method, auth failed, expired, revoked, limit reached, invalid request, and failed. Stores redacted headers, query values, and sensitive body fields; filters by path and outcome; Details view; Clear log with confirmation; one-click **Replay** uses the saved redacted request and requires studio access (skips public auth, expiry, revocation, and submission caps). Browser edition keeps the log in this browser; server edition saves `webhook-log.json` with mode 600 |
| Schedule trigger | S | Every N minutes/hours, daily at a 24h time, or custom cron: 5 fields (minute hour day month weekday) or 6 fields with leading seconds, lists, ranges, steps, month/weekday names, Sunday as 0 or 7, day-of-month OR day-of-week. Uses the workflow timezone when set (IANA; blank uses local time). Daily and cron schedules handle daylight saving changes safely. Browser local demo fires while the site is open in a tab; always-on runs need the server edition |
| Form trigger and hosted form page | S | JSON field definitions, validation, success message, optional link expiry (HTTP 410), revocation (HTTP 410), rotation (old links 404), and submission cap (HTTP 429), `/forms/<path>`, Live only. Browser local demo link `#/forms/<path>` works on this device; public links need the server edition |
| Chat trigger and hosted chat page | S | `/chat/<path>`, session id, reply extracted from the workflow's final output, optional link expiry (HTTP 410), revocation (HTTP 410), rotation (old links 404), and message cap (HTTP 429), Live only. Browser local demo link `#/chat/<path>` works on this device; public links need the server edition |
| App triggers (Gmail, Slack, GitHub, RSS, IMAP, etc.) | N | Use webhooks or schedules plus HTTP Request |
| Error Trigger node | P | Implemented as the **Error workflow** workflow setting instead of a node |
| Execute Workflow Trigger | P | Sub-workflows are called directly; the entry receives the caller's item as trigger data |
| MCP Server Trigger | N | Planned |
| Evaluation Trigger | N | Planned |
| Polling trigger helper / generic polling | P | Schedule + HTTP Request covers many polling cases |
| One-click Try-it links | S | Live workflow cards on the Studio page show **Open form**, **Open chat**, and **Test webhook** links for active, non-revoked triggers with paths; links open the public page or the local tester in the browser edition |

## 4. Expressions and data mapping

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| `{{ }}` expressions in fields | S | Full expressions preserve type; mixed strings interpolate |
| Built-in variables | P | `$json`, `$node`, `$now`, `$today`, `$itemIndex`, `$workflow`, `$execution`, `$vars`; helpers `$if(condition, whenTrue, whenFalse)` (only the chosen branch runs), `$max(...dates)` (latest), `$min(...dates)` (earliest) returning ISO text |
| n8n-compatible extras | P | `$if`, `$max`, and `$min` work as n8n-compatible helpers; `$max`/`$min` read ISO dates, epoch milliseconds, Date values, or arrays of dates and return ISO text. Still no `$input`, `$items`, `$binary`, `$env`, `$jmespath`, `$runIndex`, `$prevNode` |
| Expression autocomplete / variable picker | P | Popup suggestions inside an unclosed `{{ ... }}` for built-ins (`$json`, `$node`, `$vars`, `$now`, `$today`, `$workflow`, `$execution`, `$itemIndex`, `$if`, `$max`, `$min`), workspace variables, and workflow step names (`$node["Step"].json`). `Ctrl/⌘+Space` opens suggestions anywhere; Arrow keys and Enter/Tab accept, Escape closes. Inspector text and textarea fields also show **Insert data** pills for `$json`, workspace variables, and other steps: drag a pill into the field or click it to insert at the last caret position (or at the end). Pills are capped at 8 variables and 8 steps, with a count of hidden items in the suggestion list. Preview still uses sample data, and pills are not drag-to-map outside the Inspector |
| Input/output data views per node | S | JSON, Table, and Schema tabs with copy JSON in the Inspector step input/output, run panel, and run detail modal; accessible tabs, table captions, scrollable tables, schema tree, and row/column caps |
| Table and schema views | S | Table view shows one row per output item with columns for each field; Schema view shows inferred field types, nested objects/arrays, and samples. Very large outputs are capped with a note |
| Live expression preview | S | Inspector text and textarea fields with `{{ ... }}` show a **Live preview** with sample data using the same safe interpreter as runs (variables and step names included); unbalanced braces and expression errors show inline without running JavaScript. Preview uses sample values, not real run data |
| Instance variables (`$vars`) | S | Variables page, plain values, no per-environment scope |
| Environment access from expressions | N | Environment variables configure the server, not expression data |

## 5. Error handling and reliability

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Retry on fail per node | S | Inspector reliability section: max tries and wait in milliseconds |
| On error: continue with error field | S | Per-node override, plus workflow-level continue mode |
| Separate error output branch | S | Set a step's **If this step fails** setting to **Send to error output**. The step gains an **Error** port on the canvas. After retries, failed input items go to that port with an added `error` field; the normal outputs get no items and normal next steps are skipped. The run continues and ends as success when the error branch succeeds. Checks warns when the Error port has no link. Workflow timeouts still stop the whole run. Edges and settings round-trip in Terressamation and n8n JSON (`onError: continueErrorOutput` with the second output index in n8n) |
| Stop workflow on error | S | Default behavior, includes node name and error |
| Error workflow | S | Workflow settings can select another workflow; it receives error context |
| Workflow timeout | S | Optional **Workflow timeout** in workflow settings (1–600 seconds; leave blank for no limit). The shared engine stops the whole run at the deadline, including waits, retries, network requests, and sub-workflows; the run ends with status error and `Workflow timed out after <N> seconds.` A busy Code step is checked when it returns to the engine. Clearing the field removes the limit. Works in both editions |
| Retry a failed execution | S | Re-runs with the stored trigger input, modes available in Runs |
| Resume from failed step | N | Planned |
| Save execution progress | N | Runs complete in one request |
| Dead-letter queue / circuit breaker | N | Planned |

## 6. Sub-workflows

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Call another workflow | S | Sub-workflow node with workflow name or ID |
| Wait for completion and use child output | S | Child output becomes this step's items |
| Pass data | S | Current item JSON is passed as the child's trigger input |
| Nested sub-workflows | S | Depth limit 4 with a clear error beyond it |
| Fire-and-forget calls | N | Planned |
| Dedicated entry contract / trigger node | P | Caller data arrives at the child's first trigger or node |

## 7. Credentials and secrets

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Encrypted credential store | S | Server edition: AES-256-GCM, key from env or generated `secret.key` (mode 600) |
| Browser local demo connections | S | Ollama, OpenAI-compatible, HTTP headers saved in this browser's localStorage; masked hints in API responses, left out of exports; not passcode-encrypted; never uploaded |
| No secret values returned to browser | S | Only name, type, hint, and timestamps from list routes; API key secrets are stored only as hashes. The **Connections** page lists local API key metadata (name, prefix, scopes, created, last used, expiry, and Active or Expired status) with a refresh button, empty and error states, and a link to Developers; full API keys are never returned by the list route |
| Connection test | S | AI connections send a test prompt; HTTP header connections confirm saved. Works in the browser local demo (provider CORS and mixed-content limits apply) and on the server |
| AI connections | S | Ollama, OpenAI-compatible; server edition also supports AI Horde provider |
| HTTP header auth | S | Header map attached to HTTP Request; encrypted on the server, local in the browser demo |
| App-specific credential types | P | Each app node has token, API key, or basic-auth fields, masked in the Inspector and stripped from exports, plus optional saved HTTP header connections. No OAuth1/OAuth2 redirect flow, JWT, AWS, Google, or Azure connection types yet |
| External secret managers | N | Planned; use env-backed connections for now |
| Credential sharing / roles | N | Single-user app |
| Credential export / import commands | N | Exports intentionally omit credentials |

## 8. Environments and variables

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Instance variables | S | CRUD on Variables page, read with `$vars` |
| Per-environment variables (dev/staging/prod) | N | Single environment |
| Environment-based server configuration | S | `PORT`, `TERRESSAMATION_DATA_DIR`, encryption key, AI defaults |
| Timezone and locale controls per workflow | S | Workflow **Timezone** (IANA name, for example `America/New_York` or `UTC`) applies to daily and cron schedules and to Date & Time format tokens; leave blank for schedules to use server/browser local time and for Date & Time formatting to use UTC. Workflow **Locale** accepts a BCP 47 tag (for example `de-DE` or `en-GB`), is validated and canonicalized, and localizes Date & Time month and weekday tokens (`MMMM`, `MMM`, `dddd`, `ddd`); leave blank for the runtime default. Number formatting controls are not exposed in nodes yet |
| Secrets manager integration | N | Planned |

## 9. Executions and debugging

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Execution list with search and filters | S | Search by workflow, error, step, or data; filter by status and trigger mode |
| Run detail with step timeline | S | Input, output, logs, error, timing per step |
| Shared run links | S | Opening a run updates the URL to `/executions/<id>` (browser edition: `#/executions/<id>`). Direct links and refreshes open the run detail modal; **Copy link** copies the shareable URL. Links point to the same local browser or server where the run exists |
| Retry / re-run | S | Re-run with original trigger input; manual "Run again" too |
| Run modes | S | Manual, webhook, schedule, form, chat, error, test |
| Pin data / mock node output | S | Open a finished run in the Run panel, select a step, and click **Pin output** to save its output as mock data on that node (up to 100 items and 256 KB, sent to the node's first output). Manual and test runs use the pinned items and skip the node; live webhook, form, chat, schedule, and error runs, REST API v1 runs, and sub-workflows started by a live run ignore pinned data. Pinned nodes show a banner with **Unpin** and a **Pinned** step badge; pins travel with the workflow, version snapshots, and exports (secret-named fields are removed in exports). n8n export/import maps pinned data to `pinData`. No editor for hand-editing pinned JSON, and no pin control in the Inspector |
| Debug in editor / step through | P | Test workflow highlights the selected step; no breakpoints |
| Edit step output and re-run downstream | N | Planned |
| Cancel a running execution | N | Planned |
| Retention controls | S | **Retention** button on Runs opens **Run retention**: **Keep last** runs (whole number 10–5,000; default 500) and **Delete runs older than** Forever or 1–3,650 days (presets 7, 30, 90, 180, 365 plus a saved custom value). Saving applies cleanup immediately and shows how many runs were removed. New runs and server/browser startup also prune to the saved policy. Works in both editions; server policy is saved in `retention.json`, browser policy in local storage. Age/count only; no size-based pruning or archive-before-delete |
| Full run history without paywall | S | All modes saved locally |

## 10. Versioning and environments

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Workflow version history | S | Snapshot on each save, last 30 kept per workflow |
| Restore a version | S | Current state is snapshotted first; restore updates content and settings |
| Visual version diff | S | **Compare** in the Versions list shows details/settings changes, added/removed/renamed/changed steps with old-to-new field values, and added/removed connections. Secret-looking values are hidden. **Restore** brings back one workflow detail, one step field or property, or a whole step (removed steps return with links when both ends exist; steps added since the version can be removed) without touching other current edits. Whole-version **Restore this version** still replaces everything. Every restore asks for confirmation first and saves the current state as a version |
| Git / source control sync | N | Planned; plain JSON is easy to commit |
| Separate dev / staging / prod environments | N | One data directory |
| Active / draft workflow state | S | Live toggle |

## 11. Templates

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Curated template gallery | S | Search, category filters, preview modal, editable blueprints, and practical ready-to-use templates across everyday and work tasks |
| Guided tutorial templates | S | Two start-here **Tutorial** templates are listed first in the Template gallery. They use canvas Sticky Notes and simple no-code steps to explain opening a step, using the Inspector, running a workflow, reading the Run panel, saving, going Live, and browsing Templates and Connections. Runnable offline with Demo AI |
| Templates runnable offline with Demo AI | S | Template quality tests run against the engine |
| One-click instantiate | S | Creates a fresh workflow copy |
| In-editor templates drawer | S | **Templates** button in the builder palette and canvas opens a searchable drawer; **Insert template** adds the template's steps and connections to the current workflow with one undo step and selects the inserted steps |
| New form and chat blueprints | S | Public feedback intake and chat examples |
| Community template submission | N | Planned |
| Template versioning | N | Templates ship with the app |

## 12. AI features

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| AI Agent (prompt) | S | System prompt, user prompt with expressions, output field, provider/model/temperature |
| AI Summarizer, Classifier, Extract, Sentiment, Translate | S | Structured outputs stored on each item |
| Demo AI offline provider | S | Deterministic, no network; not a real LLM |
| Ollama provider | S | Local `/api/chat`, free |
| OpenAI-compatible provider | S | Chat completions with configurable base URL |
| AI Horde provider | S | No key; anonymous community priority |
| Provider connections and test | S | Connections page. Browser edition: local demo saved in this browser, never uploaded; server edition: encrypted at rest |
| Provider model discovery | S | **Find models** in AI nodes lists models from Ollama, OpenAI-compatible APIs, and AI Horde, then fills the Model field. Manual typing still works. Server resolves the saved connection and never returns the key; browser edition calls the provider directly (CORS applies). Discovery uses the same outbound guard and allow/deny lists as AI runs |
| Agents with tools and tool calling | N | Planned |
| Memory, vector stores, embeddings, RAG | N | Planned |
| Chat model as sub-node / cluster nodes | N | Providers are configured inside each AI node |
| Structured output schemas / guardrails | P | Extract/classify/sentiment parse and validate JSON shapes |
| AI workflow assistant | N | Planned |
| Token/cost tracking and budgets | N | Planned |
| Evaluations / dataset runs | N | Planned |

## 13. Chat and human-in-the-loop

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Hosted chat page | S | `/chat/<path>`, Live only, simple message history in the browser. Browser edition: local demo page `#/chat/<path>` on this device; public page needs the server edition |
| Chat trigger | S | Emits `{ message, sessionId }` |
| Embeddable chat widget | N | Planned |
| Wait node | P | Short pause only |
| Form trigger / hosted forms | S | Public intake forms with optional link expiry, revocation, rotation, and submission cap; browser edition has a local demo form `#/forms/<path>` on this device |
| Approval buttons (send and wait for response) | N | Planned |
| Form ending / multi-page forms | N | Single-page forms now; success message configurable |

## 14. MCP and interoperability

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| MCP client tool | N | Planned |
| MCP server trigger | N | Planned |
| n8n workflow import/export | P | Best-effort core-node mapping |
| OpenAPI document for REST API | S | OpenAPI 3.1 document at `public/openapi.yaml`, served at `/openapi.yaml` and linked from `docs/API.md` and the in-app Documentation tab. Covers REST v1 workflows, executions, templates, nodes, API-key auth, scopes, and error responses |
| Generic webhook/HTTP interoperability | S | Webhooks, forms, chat, and REST API |

## 15. Evaluations and testing

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Built-in evaluation trigger and datasets | N | Planned |
| Saved test fixtures and assertions | S | **Test cases** in the builder runs a cases JSON file against the saved workflow and shows PASS/FAIL, mismatches, output previews, and a copyable report. The format matches the CLI cases file: `name`, `input`, `expect`, `expectStatus`, and `expectErrorIncludes`, with subset matching for objects and item-by-item matching for arrays. Up to 50 cases and 256 KB per file; drafts stay in this browser's local storage per workflow. The CLI remains available for terminal and CI runs; fixtures are not shared through a server |
| CLI test runner for workflows | S | `npm run workflow -- run <file>` runs an exported Terressamation or n8n workflow; `test <file> --cases <cases.json>` runs cases; supports `--input`, `--expect`, `--expect-status`, `--offline`, and `--json`. See [CLI.md](CLI.md) |
| Our own automated checks | S | Typecheck, unit tests, production build, production smoke test |

## 16. Collaboration, users, access

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| User accounts and login | P | One shared studio access key; no per-user accounts, roles, or invites yet |
| Owner/member roles and invites | N | Planned |
| RBAC, custom roles, projects | N | Planned |
| SSO (SAML, OIDC) and LDAP | N | Planned |
| Two-factor authentication | N | Planned |
| Comments, approvals, change requests | N | Planned |
| Audit log | S | Append-only local **Audit log** page and `GET /api/audit-log` (studio access) list the newest 1,000 security-relevant events on that server or in that browser, with event and outcome filters. Events: rejected studio access keys, failed API key auth/scope checks, workflow create/update/publish/unpublish/delete/duplicate/restore, API key create/revoke, connection create/delete, variable create/update/delete, and retention settings updates. Records actor (`studio`, `api_key`, `public`, or `local` browser), target, short summary, time, and request ID. Secrets, key strings, connection data, variable values, headers, and bodies are never recorded. No clear/delete endpoint; single shared studio account means entries identify the shared session, not individual people, and anyone with filesystem access can edit local files |
| Sharing workflows and credentials | N | Export JSON and API access exist; no sharing model |
| API keys for programmatic access | S | Developers page, stored hashed (SHA-256), revocable. Each key can be limited to `read`, `run`, and/or `write` scopes and an optional expiry (1–3650 days or never). Legacy keys load with all scopes and no expiry. Browser edition: local demo keys work with in-browser `/api/v1` and the **Try it locally** console; server edition: keys for outside apps |

## 17. Self-hosting, security, and operations

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Node.js install | S | Node 20.19+ |
| Docker and Docker Compose | S | Multi-step image build, `/data` volume, healthcheck in Compose |
| Single-port production serving | S | `npm run build && npm start` |
| Mobile layout and iPhone web clip | S | Responsive layouts, web app manifest, Apple touch icon, standalone display, and an Add to Home Screen tip for iPhone and iPad |
| Open to sponsors | S | Dedicated **Sponsors** page and hamburger menu tab (`#/sponsors`) with sponsor board, support levels, FAQ, and email contact; `FUNDING.yml`; three sponsor slots |
| Legal and accessibility pages | S | Privacy, Terms, Cookies, Accessibility, and Licenses pages (`#/privacy`, `#/terms`, `#/cookies`, `#/accessibility`, `#/licenses`) linked in the menu and public footers; skip link, route focus and titles, keyboard and screen-reader labels, reduced motion, stronger contrast |
| Dark theme | S | Optional dark counterpart for the warm paper light theme (light stays the default). Toggle **Dark theme / Light theme** at the bottom of the sidebar; the choice is saved per browser (`terresamation.theme`) and applies before first render. Covers the studio, builder canvas, inspector, run panels, Connections, Variables, Webhook log, Test cases, docs, legal, and public form/chat/gate pages. Token contrast is checked for WCAG AA in `tests/dark-mode.test.ts`; keyboard focus stays visible |
| Accessibility themes | S | Floating **Accessibility** button opens an accessibility menu with Light and Dark presets plus any number of saved custom themes. A custom theme sets a custom font, text color, and background across the whole site; choices are saved in this browser only. Custom themes can be applied, saved, selected, and deleted from the menu |
| SQLite / Postgres storage | N | Atomic JSON files in `TERRESSAMATION_DATA_DIR`; existing data files are tightened to mode `0600` |
| Encryption at rest for credentials | S | Server edition: AES-256-GCM. Browser local demo connections are stored in this browser's localStorage |
| Privacy and local data | S | No cookies for work data; browser edition keeps workflows, runs, keys, API key hashes, replies, and schedule state in this browser and never sends them to GitHub or a Terressamation server; full statement and data map in [PRIVACY.md](PRIVACY.md) |
| Browser local data isolation checks | S | `tests/browser-local-demo.test.ts` and `tests/backend-isolation.test.ts`: no network calls for local API routes, no `document.cookie`, secrets masked, public triggers reject drafts and wrong paths, studio routes need the access key |
| GitHub Pages limits | S | Documented in [PRIVACY.md](PRIVACY.md#github-pages-limits): 1 GB site, 100 GB/month soft bandwidth, 10 builds/hour soft limit, 10-minute deploy timeout; site is about 2.4 MB and nothing writes to GitHub servers or the repo |
| Built-in authentication | S | One shared studio access key locks the UI and internal API in production (`TERRESSAMATION_ACCESS_KEY` or generated `access-key.txt`); development is open unless a key is set |
| Access-key rate limiting | S | 8 wrong tries per 5 minutes per client IP (in memory); a correct key still unlocks and resets the counter; set `TERRESSAMATION_TRUST_PROXY` behind a reverse proxy |
| Request rate limits | S | Per-IP limits on API, webhooks, forms, chat, and API v1; public trigger bodies capped at 512 KB |
| Security headers and CSP | S | `nosniff`, referrer and permissions policies, `frame-ancestors 'none'`, `X-Frame-Options: DENY`, COOP, CORP, HSTS (`includeSubDomains` opt-in with `TERRESSAMATION_HSTS_INCLUDE_SUBDOMAINS=1`), strict CSP on production pages, `no-store` on API responses; static site uses referrer meta and `frame-bust.js` |
| Cross-origin write protection | S | `Origin` scheme and host must match `Host` (or `Sec-Fetch-Site: same-origin`); `X-Forwarded-Host` is trusted only through a configured trusted proxy |
| Session/header redaction | S | Sensitive headers and query values (auth, token, key, signature, password, code, credential variants) stored as `[redacted]` in run history for webhooks and forms, in both editions |
| TLS termination | N | Use a reverse proxy |
| Webhook signature / token verification | S | Shared header token, Basic auth, and HMAC-SHA256 signatures with constant-time comparison; no timestamp tolerance or replay protection |
| SSRF / egress restrictions | S | Outbound HTTP, Custom API, integration, and AI requests allow only http/https, always block cloud metadata and link-local addresses, block loopback/private networks by default (`TERRESSAMATION_ALLOW_PRIVATE_NETWORK=1` to opt in), check server DNS answers, re-check redirects up to 5 hops, cap responses at 10 MB, and redact URL secrets in errors; iCloud Calendar only calls `https://*.icloud.com`. Optional host allow and deny lists use `TERRESSAMATION_OUTBOUND_ALLOW` / `TERRESSAMATION_OUTBOUND_DENY` (browser build: `VITE_TERRESSAMATION_OUTBOUND_ALLOW` / `VITE_TERRESSAMATION_OUTBOUND_DENY`) with exact hosts and `*.example.com` wildcard subdomains; deny wins, an allow list with no valid rules blocks every request, and host lists never bypass metadata, link-local, private-network, or DNS checks |
| Expression sandbox | S | `server/expression.ts` is a safe interpreter with no `eval` or `new Function`; blocks dangerous names and limits steps, depth, tokens, and output size |
| Export and import hardening | S | Exports scrub secret-named and look-alike fields, webhook URLs in any text, URL secrets in free text, inline secret assignments outside Code steps, and custom templates where detectable. Builder exports and Studio workflow card downloads warn before download when free text still looks secret, so no download path skips the scan; imports cap size/nodes/edges/depth, strip prototype keys, and ask for confirmation for Code steps |
| Code sandboxing / task runners | N | Code nodes run trusted JavaScript in-process and are not sandboxed; only run workflows you trust |
| Dev server hardening | S | `npm run dev` binds `127.0.0.1`; Vite denies `.data`, `.env*`, key files, and data JSON |
| UI path / sub-path hosting (`BASE_PATH`) | N | Planned |
| Blocking specific nodes | N | Planned |
| Backup and restore guide | S | `docs/USAGE.md` (export / import and browser data notes; clearing site data removes browser connections and keys) |
| Health endpoint | S | `GET /api/health` |
| API key management | S | Create, list, revoke; hash-only storage; scope checkboxes, expiry selection, scope badges, and Expired status in Developers; **Connections** also lists each key's metadata locally (name, prefix, scopes, dates, Active or Expired badge) and links to Developers for changes; expired keys get 401, missing scopes get 403 |

## 18. Observability

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Per-run and per-step records | S | Input, output, logs, error, duration |
| Structured application logs | S | Opt-in JSON lines with `TERRESSAMATION_LOG_FORMAT=json`, level filter with `TERRESSAMATION_LOG_LEVEL`, `x-request-id` request correlation, completed-request and error lines, and redaction of sensitive fields and secret-looking text; default pretty console output is unchanged, request lines appear only in JSON mode or with `TERRESSAMATION_LOG_REQUESTS=1` |
| Prometheus `/metrics` | N | Planned |
| OpenTelemetry tracing | N | Planned |
| Log streaming / SIEM export | N | Planned |
| Alerting on failures | P | Error workflow can call a webhook, Slack, or Discord |
| Audit events | S | Security-relevant actions are written to the local audit log (`audit-log.json` mode 600 on the server; browser localStorage in the browser edition) and shown on the **Audit log** page with event/outcome filters, target links, and request IDs. Optional structured request logs stay separate in `server/log.ts`; audit entries are also capped at 1,000 and never include secret values |

## 19. CLI and API

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Public REST API v1 | S | Server edition: workflows, activate/deactivate, run, executions, templates, nodes. Browser edition: local demo `/api/v1` with the same workflow, execution, template, and node routes plus the **Try it locally** console |
| API key authentication | S | Bearer token or `X-API-Key`; local browser demo keys are verified against SHA-256 hashes in this browser |
| API key scopes and expiry | S | `read` (GET routes), `run` (workflow run and retry), and `write` (create, edit, delete, activate/deactivate). Optional expiry 1–3650 days or never. Expired key returns 401 `This API key has expired.`; missing scope returns 403 with the scope name. Enforced in server and browser editions |
| In-app REST API for the UI | S | `/api/*`; sends the studio access key when the studio is locked |
| Web app manifest and icons | S | `/manifest.webmanifest`, `/apple-touch-icon.png`, and 192px, 512px, and maskable icons |
| Webhook endpoints | S | Server edition: `/api/webhooks/<path>`. Browser edition: local webhook tester `#/webhooks/<path>` runs active matching triggers in this browser |
| Public form and chat endpoints | S | Server edition: `/api/forms/<path>`, `/api/chat/<path>`. Browser edition: local form and chat pages on this device |
| CLI for import/export/execute | P | `npm run workflow -- run` and `test` execute workflow JSON files and built-in templates with assertions and `--json` output; no general import/export or credential CLI yet |
| OpenAPI specification | S | OpenAPI 3.1 document at `/openapi.yaml` (source: `public/openapi.yaml`), linked from [API.md](API.md) and the Documentation tab |
| SDKs | N | Planned |

## 20. Queue mode and scaling

| Capability | Terressamation | Status | Notes |
| --- | --- | --- | --- |
| Queue mode with Redis workers | N | Planned |
| Worker concurrency controls | N | Single process |
| Multi-main / high availability | N | Single process |
| Execution pruning controls | P | Count and age limits are configurable in **Runs → Retention** (10–5,000 runs; 1–3,650 days or Forever) and applied on save, on new runs, and on load. Size-based pruning and archive-before-delete are not built |
| Binary data offloading / object storage | N | Items are JSON in execution records |
| Horizontal scaling | N | Not supported; run one instance per data directory |

## 21. Licensing

| Aspect | Terressamation |
| --- | --- |
| License | MIT (OSI-approved open source) |
| Paid tiers | None |
| Feature gating | None in this repository |
| n8n license note | n8n uses the Sustainable Use License (source-available, fair-code) with enterprise features under a separate license. Terressamation does not include n8n code. |
| Branding | Terressamation name and UI are original to this project |

## Ideas beyond n8n

These are features that would make Terressamation more useful or more trustworthy, not just a smaller n8n. Some are already shipped; the rest are candidates for the roadmap.

### Shipped

- **Demo AI built in.** Every template and test runs offline with no key, so people can learn the builder before connecting a model.
- **Zero-setup template quality tests.** Deterministic AI lets the test suite assert that shipped templates give useful, non-placeholder answers.
- **One-screen public form and chat pages.** Publish a workflow and share a link without adding a separate form or chat tool. No account or embed script.
- **Export secret scrubbing beyond credentials.** Header/query rows, webhook auth tokens, credential ids, Slack/Discord webhook URLs, and secrets in free text are removed from exported files where detectable, and Builder exports and Studio workflow card downloads warn before downloading a file that still looks like it holds secrets.
- **No-account single binary-style run.** One Node process, one data folder, no database or Redis needed for local use.
- **Free run logs and version history.** The features most often gated in commercial workflow tools are available to every self-hoster.
- **Built-in Guide.** The app explains its own quick start, node library, feature coverage, gaps, and planned work, with links to Variables, Developers, Connections, and Runs.
- **CORS-enabled webhooks with standard JSON summaries.** Easy to call from a browser or another service.
- **Workflow checks before publishing.** A built-in linter flags missing triggers, duplicate public paths, required fields, disconnected steps, and likely secrets, with a preflight confirmation before going Live.
- **Visual version compare and import preview.** Compare a saved version with the current workflow before restoring, and review a summary of an imported file before creating anything.
- **Browser-speed builder tools.** Multi-select, copy/cut/paste/duplicate, and an in-editor templates drawer that inserts steps without replacing the workflow.
- **Run deep links and Try-it links.** Open and share `/executions/<id>` run details, and jump from Live workflow cards to forms, chat, or the webhook tester in one click.
- **Table and schema output views.** Read step output as JSON, a table, or an inferred schema tree.
- **Retention controls.** Set how many runs to keep and how many days to keep them on **Runs → Retention**; cleanup happens immediately and for each new run.
- **Expression helpers.** Inspector text fields suggest built-in roots, variables, and step names inside `{{ }}` and show a live sample preview using the safe interpreter; suggestions open with `Ctrl/⌘+Space`, arrow keys, and Enter/Tab.

### Candidate features

- **Dry-run mode.** Run a workflow or step against sample data with real side-effect nodes (Slack, Discord, HTTP POST, Respond) replaced by previews, so testing cannot message customers.
- **Pinned test data and replay.** Pin a node's output to test downstream steps without calling an API; turn a captured run into a fixture and replay it with mocks.
- **Visual diff between two runs.** Show why two runs produced different output.
- **AI copilot that edits the graph.** Turn a prompt into nodes and connections, explain an error, and suggest fixes with a side-by-side preview before applying.
- **One-click secret move.** Move a secret flagged by Checks into a Connection with a guided step.
- **Data privacy taint labels.** Mark items as containing PII so AI nodes warn or block before sending them to remote or community providers.
- **Webhook replay protection and request logs.** Show recent webhook attempts (accepted, rejected, auth failed) with redacted headers and one-click replay.
- **Workflow budgets and guards.** Limit runs per hour, AI calls per run, total steps, and outbound hosts per workflow.
- **Shareable read-only run links.** Signed, expiring URLs for one execution with secrets redacted.
- **Signed template packs.** Publish a template bundle with a version, checksum, and required connections; validate on import.
- **Local-first sync (optional).** Encrypted export/import of the whole workspace for moving between machines, with no account.
- **Cost and latency dashboard.** Per-workflow AI token estimates, external call counts, p50/p95 duration, and failure streaks.
- **One-click publish links.** Copy a form or chat URL that is enabled only while Live, with optional expiry and submission caps.
- **Inline data mapping.** Drag fields from the upstream node's output into inputs and see a live preview of the resolved expression.
- **Error workflow templates.** Ready-made alert flows for Slack, Discord, or a generic webhook.
- **Topic-based triggers.** One inbound webhook path fans out to many Live workflows by event type, instead of requiring a unique path per workflow.
- **Scheduled workflow digests.** A built-in weekly summary of failures, slow steps, and unused workflows to help owners maintain automations.

See [`ROADMAP.md`](ROADMAP.md) for how these might be sequenced.
