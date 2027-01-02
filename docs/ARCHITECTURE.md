# Architecture

Terressamation is a single Node.js process with a React single-page app. There is no database server, message queue, or external service required. Production builds serve the built frontend and the API from one port.

```text
Browser
  ├─ React 19 SPA (Vite build)
  │    ├─ Studio, Templates, Runs, Webhook log, Connections, Variables, Developers, Guide
  │    ├─ Builder (React Flow canvas, inspector, run panel)
  │    └─ Public form and chat pages
  └─ fetch /api/*, /api/webhooks/*, /api/forms/*, /api/chat/*
           │
Express 5 server (server/index.ts, server/app.ts)
  ├─ /api/*          internal API for the UI
  ├─ /api/v1/*       public REST API, API-key protected
  ├─ webhooks, forms, chat trigger routes
  ├─ static files + SPA fallback (production only)
  ├─ scheduler (server/scheduler.ts) — polls every 15 s
  └─ Store (server/store.ts) ── atomic JSON files in TERRESSAMATION_DATA_DIR
           │
     Workflow engine (server/engine.ts)
       ├─ DAG traversal over items
       ├─ expressions (server/expression.ts)
       ├─ AI providers (server/ai.ts)
       └─ sub-workflows, retries, error workflows
```

## Repository layout

| Path | Responsibility |
| --- | --- |
| `shared/types.ts` | Contracts shared by client, server, engine, and tests: workflows, nodes, executions, retention settings and defaults, credentials, variables, versions, API key scopes, AI requests |
| `shared/catalog.ts` | Node definitions, field metadata, defaults, defaults factory, node summaries, search matching |
| `shared/templates.ts` | Built-in blueprints and instantiation |
| `shared/schedule.ts` | Schedule config, cron parser (5 or 6 fields, lists/ranges/steps/names), timezone-aware next-run math with DST handling |
| `shared/lint.ts` | Workflow linter and preflight rules shared by the builder Checks panel |
| `shared/markdown.ts` | Safe Markdown to HTML and HTML to Markdown conversion used by the Markdown node |
| `shared/everyday-*.ts` | Offline helpers for everyday nodes: unit and recipe conversions, price and tally math, text cleanup/extraction/stats, date and time zone math, and seeded or secure random picks |
| `shared/webhook-log.ts` | Webhook log entry types, redaction for headers/query/body, normalization, caps, and filters shared by server and browser |
| `shared/audit-log.ts` | Audit log entry types, event/outcome/actor lists, text masking, normalization, 1,000-entry cap, and filters shared by server and browser |
| `server/engine.ts` | Item-array DAG runner and node handlers, including Stop and Error, GraphQL Request, and Markdown |
| `server/expression.ts` | `{{ ... }}` expression context and safe expression interpreter (no dynamic code execution) |
| `shared/outbound-url.ts` | Outbound URL checks shared by server and browser: http/https only, metadata always blocked, private network opt-in, URL redaction |
| `server/outbound.ts` | Server outbound fetch with DNS checks, redirect re-validation, timeout covering body read, and response size cap |
| `server/ai.ts` | Demo AI, Ollama, OpenAI-compatible, and AI Horde clients |
| `server/store.ts` | Persistence, workflow versions, execution history and retention pruning, variables, API key hashes with scopes/expiry, encrypted credentials, public link counters, and the webhook request log |
| `server/app.ts` | Routes, validation, webhooks (attempt logging + replay), forms, chat, versioned API, request IDs and request logging, error handler |
| `server/log.ts` | Dependency-free structured logger: pretty (default) or JSON lines, level filtering, field and text redaction, caps, and completed-request helper |
| `server/scheduler.ts` | In-process polling scheduler for Live schedule triggers |
| `server/index.ts` | Startup, seeding, production static mode, graceful shutdown |
| `src/lib/n8n.ts` | Terressamation/n8n JSON conversion, export scrubbing, and import limits |
| `shared/export-secrets.ts` | Scans finished exports for likely secrets in free-text fields; returns field labels and secret kinds only, never values |
| `src/lib/workflowDiff.ts`, `src/lib/importPreview.ts` | Pure version-diff logic and import summary preview data |
| `src/lib/dataView.ts`, `src/components/DataViews.tsx` | Row flattening, schema inference, and accessible JSON / Table / Schema output tabs |
| `src/lib/runLinks.ts` | Run deep-link URLs and public trigger path helpers |
| `src/builder/inspector/expressionAssist.ts`, `ExpressionField.tsx` | Suggestion engine and preview wrapper for Inspector text fields; suggestions use built-in roots, workflow variables, and step names, and previews use the safe expression interpreter with sample data |
| `src/builder/*` | Canvas, multi-select and clipboard, templates drawer, Checks panel, version diff modal, nodes, library, inspector (including expression suggestions and live preview), top bar, run panel, editor state and undo/redo |
| `src/pages/*` | Studio, Templates, Runs, Webhook log, Audit log, Connections, Variables, Developers, Guide, public Form/Chat |
| `public/openapi.yaml` | OpenAPI 3.1 document for the `/api/v1` REST API, copied to the built site at `/openapi.yaml` |
| `tests/*` | Vitest suites for engine, AI, expressions, API, store, scheduler, n8n conversion, template quality, contracts, lint, version diff, clipboard, data views, CLI |
| `scripts/self-check.mjs` | Typecheck → tests → production build → production smoke test |
| `scripts/smoke-api.mjs` | Boots the production server on a temporary data directory and checks real HTTP behavior |
| `scripts/workflow-cli.ts` | In-memory CLI runner for exported workflows and cases files (`npm run workflow --`) |

## Data model

A workflow is a named graph:

- **Nodes** have `id`, `type`, `name`, `position`, `config`, optional `notes`, `disabled`, reliability `settings` (`retryOnFail`, `maxTries`, `retryWaitMs`, `onError`), and optional `pinnedData` (mock output items for manual tests).
- **Pinned data** (`shared/pin-data.ts`) is validated and cloned on load/save (up to 100 items, 256 KB, JSON-only). In `manual` and `test` runs the engine returns pinned items on the node's first output without running the handler and marks the step `pinned`; live modes ignore it. Stores drop invalid or oversized pinned data. Terressamation exports scrub secret-named fields in pinned data; n8n exports map it to top-level `pinData` and the round-trip metadata, and n8n imports read both.
- **Edges** connect a `source` node and `sourceHandle` to a `target` node and `targetHandle`.
- **Settings** hold `errorMode`, optional `errorWorkflowId`, and optional `timezone` (IANA name applied to daily and cron schedules; blank or invalid falls back to local time, and an explicit empty string clears a saved timezone).
- **Active** is the Live/draft flag. Only Live workflows are reachable from webhooks, forms, chat, and schedules.

Workflows are saved as complete snapshots. Each save pushes the previous snapshot into the workflow's version history (capped at 30). Restoring saves the current state as a version first, then applies the selected snapshot.

Every step works on an array of items: `{ json: Record<string, unknown> }[]`. Handles carry separate item arrays so a Switch has `case1`, `case2`, `case3`, and `fallback` outputs, IF has `true`/`false`, Filter has `kept`/`discarded`, and Merge has two inputs.

## Execution flow

1. **Choose a start node.** The first trigger node is used by default; webhooks, forms, chat, and schedules pass the trigger node id. Manual step testing can start at any node with injected data.
2. **Normalize edges.** Invalid handles fall back to the first port. Unreachable nodes are ignored.
3. **Check for cycles.** The reachable subgraph must be acyclic. A cycle returns an execution error before any node runs.
4. **Topological delivery.** A node enters the queue when all incoming edges have delivered. Missing inputs make downstream nodes skip and pass nothing.
5. **Run each node.** Node handlers resolve expressions per item, call AI or HTTP when needed, and return items by output handle. Node-level retry repeats failing handlers up to `maxTries` with `retryWaitMs` between attempts.
6. **Handle errors.** By default the run stops and records the failing step. If the node or workflow is set to continue, the error message is added as an `error` field on each item and passed downstream. If the workflow has an error workflow configured, it runs with mode `error` and error context; error workflows do not trigger another error workflow.
7. **Collect output and persist.** Terminal nodes' non-reject outputs become the execution output. The execution is added to history, together with retry input (without headers) and any custom webhook response set by Respond to Webhook.

Each run records per-step input, output, status (`success`, `error`, `skipped`), timing, attempt count, logs from Code nodes, and any error. Logical failures are returned as execution records with `status: "error"`; they do not throw out of the engine.

Stop and Error throws with its rendered message so the run ends as an error; in Continue mode the normal error-field path passes items on. GraphQL Request uses the shared outbound guard, sends `{ query, variables }` as JSON, and returns `{ data, errors, _http }` per item. Markdown converts with the dependency-free `shared/markdown.ts` helpers, escaping raw HTML and dropping unsafe link schemes and script/style blocks.

### Triggers

| Trigger | Engine input | Notes |
| --- | --- | --- |
| Manual | Configured sample payload, or injected `triggerData` | Default start for runs without explicit data |
| Webhook | `{ body, query, headers, method }` | Sample body for manual runs; Live-only HTTP route checks method and optional header token |
| Schedule | `{ executedAt, scheduledAt }` | Scheduler compares next run against stored last-run timestamp |
| Form | `{ body, query, headers, method }` | Public form handler validates fields and marks mode `form` |
| Chat | `{ message, sessionId, history }` | Public chat handler marks mode `chat`; chat page reads the reply from a Respond to Webhook body or final output |

Webhook and form callers normally receive Terressamation's JSON summary. A Respond to Webhook node records a custom status, headers, and body on the execution; `server/app.ts` uses it when present.

### Sub-workflows

A Sub-workflow node resolves another workflow by exact id or name, passes the current item as trigger data, and runs it through the same engine with a recursion depth limit of 4. The child's output items become the node's output. Only the parent execution is saved to run history; child runs are internal unless started directly. Sub-workflow calls work even when the caller is created from an API or another workflow.

## Expressions and Code

Expressions are evaluated by a small, safe interpreter in `server/expression.ts`. It parses a limited expression language and walks the syntax tree against a fixed context: `$json`, `$node`, `$now`, `$today`, `$itemIndex`, `$workflow`, `$execution`, and `$vars`. It supports literals, property and index reads, array and object literals, arithmetic, comparisons, logic, ternary expressions, and a short list of pure helpers such as `String`, `Number`, `Boolean`, and safe string, array, and number methods. The Inspector's expression suggestions come from `expressionAssist.ts` (built-in roots, workspace variables, and step names); its **Live preview** calls the same safe interpreter with sample data and never evaluates JavaScript.

The interpreter never compiles or runs dynamic code. It only reads own properties, blocks dangerous names (`constructor`, `__proto__`, `prototype`, `caller`, `callee`, and similar), never calls functions stored in workflow data, and enforces limits on expression length, tokens, syntax nodes, nesting depth, string size, array size, and evaluation steps. Expressions cannot reach `process`, `globalThis`, `fetch`, the DOM, or browser storage. A string that is exactly one `{{ ... }}` expression keeps its raw type; mixed strings are interpolated. Errors include a short form of the expression source.

The Code node compiles user JavaScript with an async function constructor and passes `$input`, `$json`, `$itemIndex`, `$now`, `input`, a capturing `console`, and `fetch`. It supports top-level `await` and returns items, an array, or a single value. This is powerful and intentionally **not sandboxed**: on the server, Code runs with the server process's privileges. In the browser edition, Code runs in the page and can read data in this browser's storage and contact other sites. Only run workflows you trust, and only import files from sources you trust: the app asks for trust confirmation before importing a workflow that contains Code steps.

## Storage

`TERRESSAMATION_DATA_DIR` contains human-readable JSON files plus the credential key file. Writes go to a temporary file in the same directory and are renamed atomically.

| File | Contents |
| --- | --- |
| `workflows.json` | Workflow definitions |
| `executions.json` | Full executions, pruned by the retention policy (default: latest 500, no age limit) |
| `webhook-log.json` | Latest 200 webhook attempts (newest first) with redacted headers, query, and body; written with mode `600` |
| `audit-log.json` | Latest 1,000 security audit events (newest first) with actor, target labels, short summaries, and request IDs; never secret values; written with mode `600` |
| `retention.json` | Run retention policy: `maxRuns` (10–5,000, default 500) and `maxAgeDays` (`null` or 1–3,650) |
| `credentials.json` | Credential metadata plus AES-256-GCM ciphertext, IV, and auth tag |
| `secret.key` | Generated 32-byte key file (mode 600) when `TERRESSAMATION_ENCRYPTION_KEY` is not set |
| `schedules.json` | Last scheduler tick timestamp per workflow trigger |
| `variables.json` | Instance variables (plain values) |
| `versions.json` | Per-workflow version snapshots (latest 30 each) |
| `api-keys.json` | API key metadata (name, scopes, expiry, timestamps) and SHA-256 hashes; never the raw key |
| `access-key.txt` | Generated studio access key in production (mode `600`) when `TERRESSAMATION_ACCESS_KEY` is not set |

Data files are written with mode `600` and the data directory is created with mode `700`. All records live in memory for fast reads and are persisted on change. The store is process-local: run one Terressamation instance per data directory. Replacing the store with SQLite or Postgres would not change the engine contract.

The browser edition stores the same webhook log (capped at 200 sanitized entries) in browser localStorage. Both editions log every webhook attempt that reaches the route with its HTTP status and outcome, redact sensitive header, query, and body values before storage, and expose studio routes `GET /api/webhook-log`, `DELETE /api/webhook-log`, and `POST /api/webhook-log/:id/replay`. Replay runs the matching Live workflow with the saved redacted request data and requires studio access; it bypasses public auth, expiry, and submission caps. CORS preflight, rate-limited requests rejected before the route, and malformed JSON rejected by the body parser are not logged.

The browser edition stores the audit log in browser localStorage (newest 1,000 entries, `auditLog`). Both editions expose studio route `GET /api/audit-log?event=&outcome=&limit=` (newest first, limit 1–1,000, default 100) and record audit events only from server/browser route handlers. Audit entries carry actor (`studio`, `api_key`, `public`, or `local`), event, outcome, optional target type/id/name, a short fixed summary, time, and request ID. They never include raw keys, tokens, passwords, connection data, variable values, headers, bodies, or workflow contents. The audit log is append-only in the API (no delete or clear route); the 1,000-entry cap drops the oldest rows. It is a local trail stored in mutable JSON/localStorage, not tamper-proof storage, and with one shared studio account it identifies the session type rather than an individual user.

### Credentials

Credential values are serialized to JSON and encrypted with AES-256-GCM using a random 96-bit IV per record. The 256-bit key is derived from `TERRESSAMATION_ENCRYPTION_KEY` with SHA-256, or read from `secret.key` (generated with mode 600 when missing). Only ciphertext, IV, tag, and non-secret metadata are written. `GET /api/credentials` returns metadata and a masked hint; decryption happens on the server only when an execution needs the credential.

### API keys

`POST /api/api-keys` generates a random key with a `trm_` prefix, returns the raw key once, and stores a SHA-256 hash plus metadata: name, `scopes` (`read`, `run`, `write`), and optional `expiresAt`. Keys loaded from older data without scopes get all three scopes and no expiry. `/api/v1` middleware hashes the presented key, rejects expired keys with 401 `This API key has expired.`, and checks the route's required scope (GET routes need `read`; workflow run and execution retry need `run`; other mutations need `write`), returning 403 `This API key does not have the "<scope>" scope.` when it is missing. Scope checks run in both the server and browser backends. Revoking a key removes its record immediately. API keys are workspace-admin level within their scopes: they can read or change workflows the key's scopes allow, and workflow responses include tokens or URLs typed directly into node fields. Use Connections for secrets, and treat API keys as confidential admin credentials. In the browser edition, local API keys only gate the in-browser demo API and are not a security boundary.

## HTTP and UI layers

- **Logging** (`server/log.ts`): opt-in JSON lines with `TERRESSAMATION_LOG_FORMAT=json`; pretty console output stays the default. `TERRESSAMATION_LOG_LEVEL` filters by level (default `info`). Every request gets an `x-request-id` response header (safe incoming IDs are reused, otherwise a UUID). Completed API/page requests log method, path (never query strings), status, duration, and request ID in JSON mode or with `TERRESSAMATION_LOG_REQUESTS=1`; static asset GET/HEAD requests are skipped. Sensitive field names are redacted recursively and secret-looking text patterns are masked; headers, bodies, queries, and keys are never passed to the logger. Unexpected failures and webhook run failures log separate error lines with safe error name/message (no stack) and the request ID. The logger never throws into request handling.
- **Express app** (`server/app.ts`) applies JSON body limits (2 MB for studio and API v1 requests, 512 KB for public trigger bodies), validates input with small helpers, wraps async handlers, converts `InputError` to `400`, and maps unexpected errors to `500`. Public webhook, form, and chat routes return generic failure messages plus an `executionId`; full error details stay in the studio run record. The app supports `TERRESSAMATION_TRUST_PROXY` for deployments behind a reverse proxy, without trusting `X-Forwarded-*` headers by default. Security headers include a CSP with `frame-ancestors 'none'` on pages, `X-Frame-Options: DENY`, COOP, CORP, HSTS, `nosniff`, referrer policy, and permissions policy. It serves the built SPA when `--prod` or `NODE_ENV=production` is used.
- **Development server** (`scripts/dev.mjs`, `vite.config.ts`) binds the UI to `127.0.0.1` by default. Set `TERRESSAMATION_DEV_HOST` to expose it deliberately. Vite denies `.data`, `.env*`, `secret.key`, and `access-key.txt` through `server.fs.deny`. The development API stays open unless `TERRESSAMATION_ACCESS_KEY` is set.
- **API client** (`src/lib/api.ts`) is a typed fetch wrapper used by the UI and store. It sends the studio access key from session storage when present, unwraps single-resource responses, and throws `ApiError` with server messages.
- **Access gate** (`src/components/AccessGate.tsx`) wraps studio routes, asks `GET /api/session` whether the studio is locked, and shows an unlock screen when it is. Public `/forms/*` and `/chat/*` pages skip the gate.
- **Web clip and mobile** (`public/manifest.webmanifest`, `public/apple-touch-icon.png`, `src/components/IosInstallHint.tsx`) let the studio run full screen from a phone Home Screen. The shell adds safe-area padding and an iOS-only tip with Add to Home Screen steps; the tip hides after dismissal or in standalone display mode.
- **Zustand store** (`src/store/appStore.ts`) caches workflows, credentials, executions, and toasts across pages.
- **Editor hook** (`src/builder/useEditor.ts`) owns workflow loading, immutable node/edge edits, drag transactions, undo/redo history, dirty tracking, debounced autosave, and flushing before runs or navigation.
- **Builder** wires the canvas, library, inspector, top bar, and run panel. Run results come either from the live run API or from the global runs list.
- **Public pages** (`/forms/:path`, `/chat/:path`) read the same SPA bundle and call the public form/chat APIs. They do not require an API key or the app shell.
- **Builder tools:** `src/builder/clipboard.ts` and `templateInsert.ts` hold pure copy/paste/duplicate and template insertion helpers; `useEditor.ts` adds bulk `insertNodes` and `deleteNodes` actions with one undo snapshot. `LintPanel.tsx` renders `shared/lint.ts` results, `VersionDiffModal.tsx` renders `src/lib/workflowDiff.ts` output for the `GET /api/workflows/:id/versions/:versionId` endpoint, and `TemplateDrawer.tsx` lists templates for insertion.
- **Run views and links:** `src/lib/dataView.ts` flattens output items into tables and infers schema trees for `DataViews`, used in the Inspector, run panel, and run detail modal. `src/lib/runLinks.ts` builds `/executions/:runId` paths and browser-edition hash URLs; App routes the deep link to the Executions page, which reads the `:runId` parameter and updates the URL on open/close. Live workflow cards on the Studio page use the same module to link to forms, chat, and the webhook tester.
- **Import preview and version compare:** `importWorkflowJson` stays pure; `src/lib/importPreview.ts` summarizes source, name, counts, warnings, and Code steps before the import modal creates anything. `ImportWorkflowButton` keeps the 2 MB cap and the explicit Code-step trust button.
- **CLI:** `scripts/workflow-cli.ts` loads an exported workflow or template, runs the shared engine in memory with Demo AI by default, supports input and expected-output assertions, and can block network access with `--offline`. It never reads or writes the app data folder.
- **OpenAPI spec:** `public/openapi.yaml` documents the REST v1 routes, auth schemes, scopes, and error responses; Vite copies it to `/openapi.yaml` for both static and server builds, and [API.md](API.md) and the Documentation tab link to it.
- **Run retention:** `GET /api/retention` and `PUT /api/retention` (studio-authenticated) read and update the policy in both server and browser backends. The server store persists `retention.json`, validates `maxRuns` 10–5,000 and `maxAgeDays` `null` or 1–3,650, prunes on save, on new runs, and on load, and returns `{ retention, removed }` from a save. The browser store keeps the policy inside its local-storage state and prunes the same way. The Runs page **Retention** dialog edits it and refreshes the list after cleanup.
- **Expression assistant:** `ExpressionField` wraps text and textarea fields in the Inspector. It computes suggestions inside an unclosed `{{ ... }}` (or anywhere with Ctrl/Cmd+Space) from `expressionAssist.ts`, exposes listbox/option ARIA attributes with arrow-key, Enter/Tab, and Escape handling, and shows a polite live preview below the field when `{{` is present. Preview evaluation uses the same safe interpreter and sample context as workflow runs, never JavaScript `eval`.

## Scheduler

The scheduler polls every 15 seconds (configurable in tests). For each Live schedule trigger it stores the current time on first sight, computes the next run from the schedule config, and fires when that time has passed. It passes `workflow.settings?.timezone` to the shared schedule helper, which handles 5- and 6-field cron expressions, local wall-clock daily times, and daylight saving transitions with `Intl.DateTimeFormat` only. An invalid cron expression gets a far-future fallback date instead of running every minute. State is persisted so restarts do not replay missed runs or fire every schedule at once. Each scheduled run uses the same run/persist path as manual runs, including error workflows. The browser scheduler uses the same helper and schedule state in local storage.

## Security boundaries

| Boundary | Control |
| --- | --- |
| Credentials at rest | AES-256-GCM; key from env or mode-600 file |
| Credential exposure | Metadata-only API; masked hints; stripped from exports |
| Export files | Secret-named and look-alike fields, credential ids, webhook URLs in any text, sensitive URL query/userinfo values, literal `key=value` secrets outside Code steps, and detectable secrets in custom-node header/query/body templates are removed. Free text such as Code, notes, and prompts can still hold secrets, so the Builder scans the finished export and asks for confirmation before download when it finds likely secrets |
| Public REST API | Hashed API keys via Bearer or `X-API-Key`; `/api/v1` only; scopes (`read`, `run`, `write`) and optional expiry enforced in server and browser backends; expired keys get 401, missing scopes get 403; keys are admin-level within their scopes and workflow responses include literal tokens typed into node fields |
| Webhooks | Live-only, method check, optional header-token check, CORS enabled |
| Pinned test data | Manual/test runs only; live trigger modes ignore pins. Stored in the workflow and version history; JSON-only, 100 items / 256 KB per node; sanitized in exports |
| Forms and chat | Live-only, required-field validation, public by design |
| Public trigger failures | Webhook, form, and chat routes return generic errors plus `executionId`; full errors stay in studio run history |
| Studio UI and internal API | One shared access key in production: `TERRESSAMATION_ACCESS_KEY` or generated `access-key.txt` (mode `600`); hashed comparison; wrong keys rate limited per client IP, while a correct key still unlocks. Development is open unless a key is set |
| Access-key transport | `Authorization: Bearer` or `X-Terressamation-Key`; the UI keeps it in session storage |
| Cross-origin writes | `Origin` scheme + host check or `Sec-Fetch-Site` on studio routes; `X-Forwarded-Host` trusted only from a configured proxy; public trigger routes keep open CORS with `OPTIONS` preflight |
| Request limits | Per-IP in-memory rate limits on API, webhooks, forms, chat, and API v1, using `TERRESSAMATION_TRUST_PROXY` when set; 2 MB studio/v1 body cap and 512 KB public trigger cap; 300 nodes / 600 connections per workflow; imports capped at 200 nodes, 500 edges, depth 64, and file size (2 MB in the app, 5 MB in the parser) |
| Run history secrets | Sensitive headers and query values (auth, token, key, secret, password, signature, session, cookie, and similar) are redacted before an execution is saved. Run retention (count and age limits) can shorten how long runs stay stored in both editions; no size-based pruning or archive step exists yet |
| Browser hardening | `nosniff`, referrer and permissions policies, JSON escaping, `Cache-Control: no-store`; strict CSP on production pages. GitHub Pages cannot send response headers, so the static build adds a frame-bust script and referrer meta as best-effort clickjacking protection |
| Custom responses | Respond-to-Webhook header names and values are validated; hop-by-hop headers are dropped |
| API keys | SHA-256 hashes with constant-time comparison; last-use writes throttled; scoped `read` / `run` / `write` access; optional expiry; legacy keys get full scopes; scope and expiry checks mirror in the browser backend |
| Expression evaluation | Safe interpreter, no dynamic code, blocked prototype/constructor properties, length/token/depth/size/step limits |
| Code node | In-process, trusted code only; not a sandbox. In the browser edition it runs in the page with access to origin storage; workflows with Code steps need confirmation before import |
| Outbound HTTP | http/https only; cloud metadata and link-local always blocked; loopback/private networks blocked unless `TERRESSAMATION_ALLOW_PRIVATE_NETWORK=1`; server checks DNS answers and re-validates every redirect (max 5); timeout covers the whole body; 10 MB response cap; URLs in errors redact credentials and queries; iCloud Calendar limited to `https://*.icloud.com` |

See [`SECURITY.md`](../SECURITY.md) and [`USAGE.md`](USAGE.md) for security and usage guidance.

## Testing strategy

- **Unit and integration tests (Vitest, Supertest):** engine branches, retries, sub-workflows, new nodes (Stop and Error, GraphQL Request, Markdown), expressions and expression suggestions/preview (`tests/expression-ux.test.ts`), AI providers with mocked fetch, import/export security and preview, version diff, import preview, API validation, API v1 auth with scopes and expiry (`tests/api-key-scopes.test.ts`), studio access key, rate limits, CSRF checks, header redaction, security headers, store persistence, run retention (`tests/retention.test.ts`), cron/timezone scheduler ticks (`tests/schedule-cron.test.ts`), workflow linter rules, builder clipboard and template insertion, run links, data views, workflow CLI, local links/timezone clearing, catalog contracts, template quality.
- **Contract tests:** every node has valid fields, defaults, ports, icon in both icon registries, and a non-empty summary; every template is acyclic, wired, and has a trigger and AI step.
- **Self-check:** `npm run check` runs typecheck, all tests, a Vite production build, and a smoke test against a freshly booted production server with a temporary data directory.
- **Manual browser checks:** Chromium preview checks cover the main pages and builder flows. There is no committed cross-browser end-to-end suite yet; see the roadmap.
