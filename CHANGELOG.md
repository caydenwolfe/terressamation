# Changelog

All notable changes to Terressamation are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Ten everyday helper nodes.** **Unit Converter** (`core.units`), **Date Difference** (`core.dateDiff`), **Time Zone Convert** (`core.timeZone`), **Find Details** (`core.extractInfo`), **Price & Split** (`core.priceCalc`), **Recipe Scaler** (`core.recipeScale`), **Tidy Text** (`core.cleanText`), **Text Stats** (`core.textStats`), **Count Repeats** (`core.tally`), and **Random Picker** (`logic.pick`) cover common home, money, cooking, travel, school, and planning tasks with plain settings. All ten run offline in both editions, have node docs and settings, and export to n8n as Code placeholders.
- **More Checks rules.** The workflow linter now warns about revoked public links and duplicate step names, flags invalid cron expressions, daily times, and intervals, warns about invalid workflow timezones, and flags Lookup Table JSON that is empty, invalid, or not an object.
- **Four new logic nodes.** **Lookup Table** (`logic.lookup`) maps values with a JSON table and splits matched and unmatched items. **Time Window** (`logic.timeWindow`) routes items by time of day and weekday in a timezone, including overnight windows. **Top per Group** (`logic.topPerGroup`) keeps the top or bottom N items per group in original order. **First Value** (`logic.firstValue`) picks the first non-empty value from up to three fields, keeping 0 and false as real values. All four run offline in both editions, have node docs and settings, and export to n8n as Code placeholders.
- **Revocable public links and rotation.** Form, chat, and webhook trigger cards add **Revoke link**, **Restore link**, and **Rotate link**. A revoked link returns HTTP 410 `This link has been revoked.` in both editions until restored. Rotation replaces the path with a new random `form-`, `chat-`, or `hook-` value so the old link returns HTTP 404, while expiry, submission limits, and used counts stay the same. Webhook attempts against a revoked link are logged with outcome `revoked`, replay skips revocation, and Try-it links on Live workflow cards skip revoked triggers.

### Security

- **API key check before body parsing.** `/api/v1` keys and scopes are now checked before the JSON body parser runs. Missing, invalid, or expired keys get `401` on malformed or oversized bodies; requests with a valid key still get `400` for malformed JSON and `413` over 2 MB.
- **Custom webhook headers in CORS preflight.** `OPTIONS /api/webhooks/<path>` now allows the custom auth header name and HMAC signature header name configured on Live webhooks for that path, so browser callers can pass preflight. Invalid header names are ignored.
- **Dev API loopback.** The API started by `npm run dev` now binds `127.0.0.1` by default instead of `0.0.0.0`; set `API_HOST` to opt in to another address. Production still binds `0.0.0.0` (or `HOST`).
- **Stricter data-file deny lists.** `.gitignore`, `.dockerignore`, the Vite dev server, and the web build check now cover `folders.json`, `custom-nodes.json`, `schedules.json`, `audit-log.json`, `webhook-log.json`, `public-limits.json`, and `retention.json`. Older copies of `access-key.txt` and `audit-log.json` are tightened to owner-only permissions on startup.
- **Server serves `/.well-known/security.txt`.** The static server edition returns the security contact file instead of 404, and returns 404 for extensionless tool files such as `/Dockerfile` instead of the app shell.
- **HSTS opt-in for subdomains.** `Strict-Transport-Security` now sends `max-age=31536000` by default; set `TERRESSAMATION_HSTS_INCLUDE_SUBDOMAINS=1` to add `includeSubDomains` when every subdomain uses HTTPS.
- **Webhook log header redaction parity.** The browser edition now redacts a configured custom auth header on revoked, expired, or wrong-method webhook attempts, matching the server edition.
- **Narrow static fallback.** The server edition returns 404 for dotfiles, dot segments, missing asset paths, and file-like paths instead of the app shell, so file probes stay unambiguous.
- **Stricter File node paths.** `core.file` rejects leading slashes, Windows drive letters, and `.` or `..` segments instead of treating absolute paths as relative.
- **Custom API definitions checked on save.** Workflow create and update return HTTP 400 for invalid embedded `customDef` objects instead of silently dropping them.
- **No server-only File or DNS code in the web bundle.** The static build now swaps the server File helper and Node DNS loader for browser stubs.

### Fixed

- **Top per Group ties.** Equal values now keep input order in both Highest first and Lowest first directions, as the docs say.
- **Focus in public link and webhook log controls.** Rotate confirm moves focus to Rotate now and Escape cancels; Clear log confirm moves focus to Cancel, closes on Escape, and restores focus; Replay keeps focus on the active row. The revoked-link note now uses the darker danger text color, tag remove buttons are 24px targets, and the local Open link has a descriptive label.

## [1.10.0] - 2027-01-01

### Added

- **Connections API key list.** The **Connections** page now lists local API key metadata (name, prefix hint, scopes, created, last used, expiry, Active or Expired) with loading, error, empty, and refresh states. It never shows full keys and keeps the local-only wording: browser-edition keys and connections stay in that browser on that device; server-edition keys need studio access to that server. Management stays in **Developers**.
- **Public trigger expiry and submission caps.** Form, chat, and webhook triggers gain an optional local expiry (`YYYY-MM-DDTHH:MM` or ISO with timezone) and maximum accepted submissions. Counters persist in `public-limits.json` (mode `0600`) on the server and in browser storage. Expired links return 410, full links return 429, and failed auth, wrong method, or validation errors do not use up a submission.
- **Outbound allow and deny lists.** `TERRESSAMATION_OUTBOUND_ALLOW` / `TERRESSAMATION_OUTBOUND_DENY` (and browser `VITE_` variants) add exact hosts or `*.domain` rules for outbound requests and redirect hops. Deny wins, invalid allow lists fail closed, and SSRF, private-network, and metadata checks still apply.
- **Workflow tags editing and filtering.** Workflow settings include a tag chip editor (up to 12 tags), and the Dashboard filters workflows by tag and shows tag chips on cards.
- **Expression insert pills.** Inspector text fields show **Insert data** pills for `$json`, workspace variables, and step names; click or drag a pill into the field to insert at the caret.
- **Selective version restore.** The version diff adds per-item **Restore** and **Remove** buttons for changed details, node fields, notes, and steps, with confirmation, so you can restore part of a saved version instead of the whole workflow.
- **Sticky notes.** New canvas-only **Sticky Note** node (`core.note`) with text and yellow, pink, blue, or green paper colors. Notes have no ports, never run, are ignored by Checks, stay in workflow JSON and versions, and map to n8n sticky notes on export and import.
- **Webhook request log with replay.** New **Webhook log** page and studio endpoints list the newest 200 webhook attempts with outcome (accepted, not found, wrong method, auth failed, expired, limit reached, invalid, failed), workflow/step/run links, and redacted headers, query, and body. **Replay** reruns the active matching workflow from the saved redacted request (needs studio access; skips public auth, expiry, and caps) and records a new entry with `replayedFrom`.
- **In-app test cases panel.** Builder **Test cases** opens a modal that saves cases JSON per workflow in this browser, loads files, runs cases against the saved workflow, and shows PASS/FAIL results with mismatches using the same cases format and matching rules as the CLI (50 cases / 256 KB limits).
- **Provider model discovery.** AI nodes gain a **Find models** button that lists models from the connected Ollama, OpenAI-compatible, or AI Horde connection and fills the Model field; manual typing still works. Keys stay on the server (or in the local browser connection) and are never returned.
- **Pin data / mock node output.** Pin any step's output from the run panel. Manual and test runs use pinned items on the node's first output without running the node, and mark the step **Pinned**; live webhooks, forms, chat, schedules, sub-workflows called from live runs, and REST API v1 runs ignore pins. Pins are capped at 100 items / 256 KB per node, saved in workflows and versions, included in n8n and Terressamation exports with secret-named fields scrubbed, and shown in the run panel with a pinned-node banner and Unpin controls.
- **Dark theme.** An optional warm dark counterpart to the paper theme, toggled from the sidebar footer and saved per browser, with dark styles across the studio, builder, canvas, inspector, run panels, webhook log, audit log, test cases, and public pages. Light remains the default and dark tokens are checked for WCAG AA contrast.
- **Workflow locale and localized dates.** Workflow settings gain a validated BCP 47 **Locale** field. Date & Time **Format a date** supports `MMMM`, `MMM`, `dddd`, and `ddd` tokens using the workflow locale and timezone, while numeric tokens keep their prior UTC behavior when no timezone is set. Locale round-trips n8n metadata.
- **XML and HTML nodes.** New dependency-free **XML** node (`core.xml`, parse XML to JSON and build XML from JSON, with DOCTYPE/ENTITY rejection and size, depth, and element caps) and **HTML** node (`core.html`, extract text, title, or links without executing or fetching anything, skipping dangerous link schemes). Both map to n8n XML and HTML nodes.
- **Expression helpers.** Expressions add `$if(condition, whenTrue, whenFalse)` with lazy branches, `$max(...dates)` and `$min(...dates)` date pickers returning ISO text, plus autocomplete suggestions.
- **Audit log.** New local, append-only **Audit log** page and endpoint store the newest 1,000 security-relevant events (studio/API key auth failures, workflow create/update/publish/unpublish/duplicate/restore/delete, API key create/revoke, connection create/delete, variable create/update/delete, and retention updates) with actor (studio, API key, or local), target, outcome, and request ID. Secrets, keys, headers, and bodies are never recorded. Server entries are saved in `audit-log.json` (mode `0600`); browser entries stay in local storage.
- **Structured JSON application logs.** Server logging supports `TERRESSAMATION_LOG_FORMAT=json`, `TERRESSAMATION_LOG_LEVEL`, and `x-request-id` request correlation, with completed-request lines (method, path without query, status, duration, request ID) and redaction of sensitive fields and secret-looking text. Pretty console output stays the default; `TERRESSAMATION_LOG_REQUESTS=1` enables request lines in pretty mode.

### Changed

- **Date & Time format help** in the Inspector, node docs, and node guide now lists the localized tokens and describes workflow timezone and locale behavior.
- **Version and docs.** The browser edition badge, health endpoint, OpenAPI spec, README, and roadmap are updated to 1.10.0.

### Tests

- Added tests for public limits, tags UI, expression pills and extras, outbound allow/deny policy, selective version restore, sticky notes, webhook log and replay, test cases UI, model discovery, pin data, dark theme and contrast, workflow locale, structured logs, Connections API keys, XML and HTML nodes, and audit log (841 tests across 62 files).

## [1.9.0] - 2027-01-01

### Added

- **Working Connections and API key links from Variables.** The Variables page now uses app Router links to **Connections** and **Developers**, so the old `/connections` 404 is gone in the browser and server editions. `/api-keys` and `/keys` redirect to Developers. The **Connections** page now explains that browser-edition connections and REST API keys stay in that browser on that device (other browsers and devices cannot see them; anyone using the same browser profile can, so shared computers need care or site-data cleanup), links to **Developers** for REST API keys, and keeps the encrypted-on-server wording for the server edition.
- **Cron schedules and workflow timezones.** Schedule triggers gain **Custom (cron)** with 5-field (`minute hour day month weekday`) or 6-field (leading seconds) expressions, supporting lists, ranges, steps, `JAN–DEC` and `SUN–SAT` names, Sunday as `0` or `7`, and standard day-of-month OR day-of-week matching. Workflow settings gain an IANA **Timezone** field used by daily and cron schedules, with DST-safe conversion (nonexistent spring-forward times skipped, repeated fall-back times ordered), a warning for unknown zones, and clearing back to local time. Server and browser schedulers pass the workflow timezone, and cron expressions round-trip n8n JSON.
- **REST API key scopes and expiry.** API keys can be limited to `read` (GET routes), `run` (workflow run and retry), and/or `write` (create, edit, delete, activate/deactivate), with optional expiry from 1 to 3,650 days or never. Legacy keys load with all scopes and no expiry. Expired keys return 401 `This API key has expired.`; missing scopes return 403 with the scope name. The Developers page adds scope checkboxes, an expiry selector, scope badges, expiry text, and an Expired badge. Enforced in server and browser editions.
- **Builder multi-select, copy/paste, and duplicate.** Select several nodes with Shift/Ctrl/Cmd-click or Shift-drag; `Ctrl/⌘+C`, `Ctrl/⌘+X`, `Ctrl/⌘+V`, and `Ctrl/⌘+D` copy, cut, paste, and duplicate with internal edges remapped and fresh IDs; Delete removes the whole selection. The in-memory clipboard offsets repeated pastes, selects new nodes, and uses one undo step. Shortcut help updated.
- **In-editor templates drawer.** A **Templates** button in the step palette and on the canvas opens a searchable drawer with template previews. **Insert template** adds the template's steps and connections to the current workflow (offset beside existing steps), selects them, and can be undone in one step.
- **Workflow linter and publish preflight.** The new **Checks** panel flags empty workflows, missing or disabled triggers, missing or invalid public paths, duplicate paths within a workflow, Live path clashes across workflows (forms, chat, webhooks with overlapping methods), missing required fields, orphan and dead-end steps, and likely secrets typed into ordinary fields. It has **Copy report**, and publishing a draft with errors now opens a confirmation listing the errors with **Cancel** or **Publish anyway**.
- **Visual version diff.** Each saved version in the **Versions** menu has a **Compare** action that loads the full version through the new `GET /api/workflows/:id/versions/:versionId` endpoint (server and browser) and shows a visual diff against the current workflow: changed details and settings, added/removed/renamed/changed steps with field-level old and new values, and added/removed connections. Secret-looking values are hidden. Restore from the diff requires confirmation.
- **Import preview.** Every imported Terressamation or n8n JSON file now shows a preview before anything is created: source format, file name, workflow name and description, step, connection, and trigger counts, warnings and skipped items, and a clean-import notice. Code steps keep the explicit trust warning and trust button. The 2 MB size cap and validation errors are unchanged.
- **Shared run links and Try-it links.** Run details now live at `/executions/<runId>` (hash routing supported in the browser edition) and open on direct load or refresh; opening or closing a run updates the URL, filters survive, retries update the link, and the detail modal has **Copy link**. Live workflow cards on the Studio page show one-click **Open form**, **Open chat**, and **Test webhook** links for non-disabled triggers with paths, without nesting links inside the main card link. Unknown run links show an error inside the modal.
- **New built-in nodes.** **Stop and Error** (`core.stopError`) stops the run with a rendered message. **GraphQL Request** (`core.graphql`) sends queries with variables, headers, an optional Header auth connection, timeout, and the shared outbound guard, returning `data`, `errors`, and HTTP details. **Markdown** (`core.markdown`) converts Markdown to safe HTML or HTML to Markdown without dependencies: raw HTML is escaped, `script`/`style` blocks are dropped, and unsafe link schemes are removed.
- **Table and schema data views.** Step input/output, run-panel output, and run-detail output now have accessible **JSON**, **Table**, and **Schema** tabs, with a scrollable table, inferred schema tree, row and column caps, empty states, keyboard tab navigation, and copy JSON. JSON remains the default view.
- **OpenAPI 3.1 specification.** New `public/openapi.yaml` (served at `/openapi.yaml` and built into `docs/`) documents every REST API v1 path, method, auth scheme (`Authorization: Bearer` and `X-API-Key`), scope requirement, request body, response schema, and 401/403/404/429 responses. [docs/API.md](docs/API.md) adds the OpenAPI section and scope/expiry documentation, and the Documentation tab links to the spec.
- **Workflow CLI test runner.** `npm run workflow -- run <file>` runs a Terressamation or n8n workflow JSON file (or a template) offline with `--input`, `--input-file`, `--expect`, `--expect-file`, `--expect-status`, `--expect-error`, `--offline`, and `--json`. `test <workflowFile> --cases <casesFile>` runs multiple cases with PASS/FAIL output. Exit codes are 0 pass, 1 failure or mismatch, 2 usage or file error. It never reads or writes app data. See [docs/CLI.md](docs/CLI.md).
- **Run retention controls.** **Retention** on the Runs page keeps the last 10–5,000 runs (default 500) and can delete runs older than 1–3,650 days or keep them forever. Server and browser stores share the rules and prune on save, on new runs, and on load. `GET` and `PUT /api/retention` are studio-authenticated and validated; the server saves the policy in `retention.json`. Deep-linked runs close cleanly if removed.
- **Expression autocomplete and live preview.** Text and textarea fields in the Inspector suggest built-in roots, workspace variables, and step references inside `{{ ... }}` (or with `Ctrl/⌘+Space`), with an accessible listbox and keyboard controls. A live preview evaluates expressions with sample data through the same safe interpreter used by runs, shows errors inline, and updates as you type.
- **Webhook Basic auth and HMAC signatures.** Webhook triggers keep **None** and **Shared secret header** and add **Basic auth** (username and password, constant-time credential check, `WWW-Authenticate` on failure) and **HMAC signature** (HMAC-SHA256 over the raw request body; accepts `sha256=<hex>` or plain hex in the default `X-Terressamation-Signature` header or a custom header; constant-time comparison). Header tokens keep working. Signature headers are redacted in stored run metadata, new default headers are allowed in CORS, secret fields are scrubbed from exports, and the local webhook tester can send extra headers and sign the compact JSON body. No timestamp tolerance or replay protection is included.
- **Workflow timeout.** Workflow settings add an optional **Workflow timeout** (1–600 seconds; leave blank for no limit). The shared engine stops the whole run at the deadline across nodes, waits, retry delays, network calls, and sub-workflows, marks the active step as error, skips later steps, and ends with `Workflow timed out after <N> seconds.` Timeout overrides Continue on error, and a busy Code step is checked when it returns to the engine.

### Changed

- **Schedules and settings cleanup.** Workflow timezones can be cleared from the Inspector and through the API (empty or null timezone removes the saved value). Cron schedules map to n8n Custom (Cron) mode on export and import. New core nodes map to n8n exports while round-trip metadata keeps exact configurations.
- **Documentation.** Updated [README.md](README.md), [docs/FEATURES.md](docs/FEATURES.md), [docs/ROADMAP.md](docs/ROADMAP.md), [docs/USAGE.md](docs/USAGE.md), [docs/CONNECTIONS.md](docs/CONNECTIONS.md), [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/PRIVACY.md](docs/PRIVACY.md), [docs/ACCESSIBILITY.md](docs/ACCESSIBILITY.md), [docs/NODES.md](docs/NODES.md), [docs/API.md](docs/API.md), and new [docs/CLI.md](docs/CLI.md). The browser-edition docs now state clearly that connections are local storage rather than encrypted with a server key.

### Security

- **Least-privilege API keys.** Scoped keys with optional expiry limit what a leaked key can do, in both editions. Expired-key and missing-scope errors are explicit 401/403 responses; legacy keys remain compatible.
- **Webhook request authentication.** Basic auth and HMAC-SHA256 signatures add stronger options than a shared header token. Signature checks use the exact received bytes, credentials compare in constant time through Web Crypto digests, and failure responses are generic. Webhook tester signing uses the compact JSON body and the docs state the replay-protection limit.
- **Secret visibility.** Version diffs hide secret-looking config values, including nested header, query, key-value row, JSON-string, and custom-template values; webhook auth secrets use masked password inputs; the linter warns about likely secrets typed into ordinary fields without flagging dedicated webhook auth fields; new webhook secret fields are scrubbed from exports and redacted from run metadata.
- **Safer imports and connections.** Import preview shows warnings, skipped items, and Code-step trust warnings before any workflow is created. Browser Connections and API keys show local-only isolation wording so users do not assume server-style encryption.

### Fixed

- The Variables page **Connections** link no longer leads to a 404 on GitHub Pages or hash-routed browser pages.
- Clearing the workflow timezone now removes it instead of silently keeping the old value in both editions.
- Deep links to runs open the correct run even when the current list filters would hide it.
- Browser and server schedule, API key, and retention data load defensively when older or partial records are present.

### Tests

- Added tests for cron and timezone schedules, API key scopes and expiry, builder clipboard, run links, workflow linter, OpenAPI spec, version diff, import preview, new nodes, data views, builder templates, workflow CLI, retention, expression assists, webhook auth, workflow timeout, and Variables/Connections links and timezone clearing (623 tests across 45 files).

## [1.8.0] - 2026-12-31

### Added

- **Sponsors page and hamburger menu tab.** New `#/sponsors` page and **Sponsors** tab in the hamburger menu. The page shows the sponsor board, suggested support levels (Supporter, Builder, Partner), how sponsorship works, what sponsorship pays for, what it never buys (no access to user data, no tracking, no paywall), an FAQ, and the **Contact for sponsorship** button. No payment is taken on the site. Sponsor links allow only `http://` and `https://` with `noopener noreferrer`.
- **Legal and accessibility pages.** New in-app pages at `#/privacy`, `#/terms`, `#/cookies`, `#/accessibility`, and `#/licenses`, linked from the hamburger menu and public form and chat footers. New Markdown policies in `docs/TERMS.md`, `docs/COOKIE_POLICY.md`, `docs/ACCESSIBILITY.md`, and `docs/LICENSES.md`; `docs/PRIVACY.md` now includes the same links and effective date.
- **Accessibility pass (WCAG 2.2 AA target).** Skip-to-content link, one `main` landmark per page, route titles and focus handling with a screen-reader route announcer, visible focus styles, mobile menu focus trap, Escape handling and focus return, modal `inert` background handling, labelled form controls with error associations, live regions for results and chat messages, keyboard-sized touch targets, reduced-motion and forced-colors rules, and stronger contrast tokens. Accessibility Statement added.
- **Trust and platform files.** `public/robots.txt`, `public/.well-known/security.txt`, `public/security.txt`, `public/frame-bust.js`, and `.github/dependabot.yml`.

### Changed

- **Contrast tokens.** Darkened `--muted`, `--faint`, and `--warning` to improve normal-text contrast on paper and surface colours.
- **Dev server binds localhost.** `npm run dev` and `npm run dev:web` bind `127.0.0.1` by default. Set `TERRESSAMATION_DEV_HOST` for deliberate LAN or preview access. Removed hardcoded preview host names from `scripts/dev.mjs`.
- **CI and build checks.** GitHub Actions are pinned to full commit SHAs with read-only permissions and `persist-credentials: false`. CI runs `npm audit --omit=dev --audit-level=high` and validates the web build in a temporary folder. `scripts/build-web.mjs` checks the CSP, referrer meta, frame-bust script, trust files, no source maps, and local-only scripts and styles. `package.json` `dev:web` binds `127.0.0.1`.
- Docker Compose adds `no-new-privileges`, dropped capabilities, and init process. Dockerfile adds OCI labels.

### Security

- **Expressions are now a safe interpreter.** Removed `new Function` from `server/expression.ts`. Expressions allow only literals, property and index reads, operators, and pure helpers, with blocked dangerous names and hard limits on length, tokens, depth, and steps. This closes arbitrary code execution, environment and `localStorage` theft, and infinite loops through expressions in both editions.
- **Outbound request guard.** New `shared/outbound-url.ts` and `server/outbound.ts` apply to HTTP, Custom API, integration, AI, and iCloud Calendar requests. Only `http://` and `https://` URLs without embedded credentials are allowed. Cloud metadata and link-local addresses are always blocked. Loopback and private networks are blocked by default; set `TERRESSAMATION_ALLOW_PRIVATE_NETWORK=1` (or `VITE_TERRESSAMATION_ALLOW_PRIVATE_NETWORK=1` at browser build time) for local Ollama or LAN services. Server DNS answers are checked (DNS failures, empty answers, and timeouts block the request), IPv4-embedded IPv6 transition forms (mapped, compatible, NAT64, 6to4, Teredo) are checked or rejected, redirects are re-validated up to 5 hops with credential headers stripped cross-origin, timeouts cover the whole response body, responses are capped at 10 MB, and URLs in errors are redacted. iCloud Calendar only calls `https://*.icloud.com` hosts.
- **Export secrets and import safety.** Exports now scrub secret-named fields, sensitive headers and query rows, webhook URLs, URL query secrets and userinfo, custom-node headers/query/body templates and defaults where detectable, and drop `credentialId`. Free-text fields are still exported as written. Imports cap files at 2 MB in the UI (5 MB parser cap), cap nodes and edges, limit nesting depth, strip `__proto__`/`constructor`/`prototype` keys, and reject dangerous custom-node field keys. Importing a workflow with Code steps now opens an accessible trust warning and requires confirmation.
- **Public trigger safety.** Failed webhook, form, and chat runs return generic errors plus an execution ID in both editions; full errors stay in studio run history. Query and header redaction now covers `key`, `api_key`, `access_key`, `signature`, `sig`, `pwd`, `passwd`, `code`, and `credential` variants in both editions. Public trigger bodies are capped at 512 KB (studio bodies stay at 2 MB).
- **Server hardening.** Added frame-ancestors `'none'`, `X-Frame-Options: DENY`, COOP, CORP, and HSTS headers. Same-origin checks compare scheme and `Host` and ignore `X-Forwarded-Host` unless `TERRESSAMATION_TRUST_PROXY` is configured. A correct access key still unlocks after wrong-key lockout while wrong keys stay rate-limited. Forms and chat now answer CORS preflight `OPTIONS`. Workflow create caps names, descriptions, and node text; saved connections are capped at 50; existing data files are tightened to `0600`.
- **Static site clickjacking and privacy.** Added referrer meta and external `frame-bust.js` (hides framed pages and shows a direct-open notice). Added server CSP `frame-ancestors 'none'`. Docs disclose that GitHub Pages shares one origin per account, so sibling pages under the same `github.io` account can read this site's local storage.
- **Dev server data leak fixed.** Vite `server.fs.deny` now blocks `.data/**`, data JSON files, `.env*`, key and certificate files, and `access-key.txt`. Dev headers add frame, nosniff, and referrer protections.
- **Dependency advisories.** Production dependencies have 0 known advisories (`npm audit --omit=dev`). Dev-only advisories in Vitest 3 tooling are tracked by Dependabot and are not shipped; CI gates on the production audit.
- **New tests.** Added security tests for expressions, outbound requests, import/export scrubbing, server hardening, client/browser parity, build/platform checks, and accessibility (394 tests across 27 files).

### Fixed

- Public webhook, form, and chat errors no longer leak downstream error text to anonymous callers.
- iCloud Calendar no longer sends the Apple ID app-specific password to non-iCloud URLs.
- `resolveValue` and import paths no longer allow prototype-key surprises.

## [1.7.0] - 2026-12-31

### Added

- **Local browser demo for keys, triggers, and schedules.** The browser edition now includes local versions of features that used to need the server edition: saved provider keys under **Connections** (Ollama, OpenAI-compatible with API key, and HTTP header connections; stored in this browser and usable by AI and HTTP steps), API keys under **Developers** (shown once, only a SHA-256 hash stored in the browser, plus a **Try it locally** API console and in-browser `/api/v1` routes), a local webhook tester at `#/webhooks/<path>` for active Webhook triggers (path, method, and header-token checks), local form and chat pages at `#/forms/<path>` and `#/chat/<path>` when a workflow is Live, and a local scheduler that runs due Schedule triggers while the site is open in a tab. External webhook URLs, public links for other people, always-on schedules, and REST API keys for outside apps still need the server edition.
- **Privacy statement.** A clear notice in the app and in [`docs/PRIVACY.md`](docs/PRIVACY.md) says that personal work data is not shared: workflows, runs, prompts, folders, custom nodes, saved provider keys, API keys, form replies, chat messages, and schedule state stay in this browser on this device and are never sent to GitHub or any Terressamation server. Only workflow steps that call outside APIs send data to those APIs. No cookies are used for work data, because cookies are small, travel with every request (including to GitHub Pages), and cannot hide data from other users of the same browser.
- **Documentation tab and node guide.** New **Documentation** tab at `#/documentation` with a privacy section, local demo guide, how runs and nodes work in code, and a searchable reference for every node. New [`docs/NODES.md`](docs/NODES.md) documents all 63 built-in and integration nodes plus custom API nodes: what each does, how it runs, and where it lives in code. Data lives in `shared/node-docs.ts`.
- **Isolation checks.** New tests in `tests/browser-local-demo.test.ts`, `tests/backend-isolation.test.ts`, and `tests/node-docs.test.ts` check local demo behavior, confirm browser API routes make no network requests and do not use cookies, confirm the browser storage key does not appear in server code, confirm public server routes never return secrets, and confirm protected routes reject requests without the studio access key or a valid API key.

### Changed

- **Browser Live wording and links.** Webhook, form, chat, schedule, Connections, Developers, and Dashboard copy now explains what works locally in the browser and what still needs the server edition. Form and chat cards build hash links that work on GitHub Pages.
- **Browser AI fetch binding.** The default `fetch` in `server/ai.ts` is now wrapped so browser provider calls stay bound to the global object.
- **Docs and hosting notes.** README, usage, connections, security, and feature docs cover the local demo, privacy statement, Documentation tab, node guide, and GitHub Pages free limits (1 GB published site, 100 GB/month soft bandwidth, 10 builds/hour soft limit, 10-minute deploy timeout, no commercial hosting). Workspace data never goes to GitHub servers or the repository.
- Rebuilt the `docs/` browser edition at version 1.7.0.

### Security

- **Local demo secrets stay local.** Saved provider keys are kept only in this browser's local storage and masked in API responses; they are not part of exports or sent to GitHub. Local API keys are stored only as SHA-256 hashes. Local webhook and trigger routes run only active workflows with a matching path and method, enforce header-token auth when set, and redact auth headers from saved run inputs. Server-edition saved connections remain encrypted at rest with AES-256-GCM.
- **Shared-device limit.** Saved provider secrets in the browser edition are not passcode-encrypted. Anyone who uses the same browser profile on the same device can open the site and read them. Use separate browser profiles on shared computers or the server edition.

## [1.6.0] - 2026-12-31

### Added

- **Workflow folders.** Studio now has folders for saved workflows. Create, rename, and delete folders inline, filter the workflow list by folder, and move a workflow with the folder selector on each card. Deleting a folder moves its workflows back to **No folder**. Folders live in browser local storage in the browser edition and in `folders.json` in the server data folder. New routes: `GET/POST /api/folders` and `PATCH/DELETE /api/folders/:id` in both editions.
- **Workflow download.** Each workflow card has a **Download** button that saves the workflow as Terressamation JSON, ready to import on another device or in the server edition. Downloaded files keep embedded custom API node definitions and strip tokens, passwords, and API keys.
- **Custom API nodes.** A new **Custom API** page builds reusable nodes for any HTTP API: method, URL, headers, query, and body templates with `{fieldKey}` placeholders and `{{ expressions }}`, auth (none, bearer token, API key header, basic), result key, and your own settings fields. Definitions save in this browser (or `custom-nodes.json` on the server) and appear in the builder palette under **Actions**. Each node carries a copy of its definition (`customDef`), so downloaded workflows and imports keep working, and the inspector shows the saved fields. The engine runs them with clear errors, timeouts, and result shaping. New routes: `GET/POST /api/custom-nodes` and `PUT/DELETE /api/custom-nodes/:id`.
- **Service setup guide.** New [`docs/CONNECTIONS.md`](docs/CONNECTIONS.md) explains setup for all 31 app and integration nodes, Slack and Discord webhooks, and custom API nodes: what key or token each service needs, where to create it, OAuth scopes, token lifetimes, and an app-specific password for iCloud Calendar (Apple does not use an API key for CalDAV). Linked from the README, usage guide, feature map, and in-app Guide.

### Fixed

- **Browser `fetch` binding.** The engine now wraps the global `fetch` so browsers keep `this` bound to the global object. HTTP Request, app/integration nodes, and custom API nodes can call APIs from the browser edition instead of failing with "Illegal invocation".

### Changed

- **Saved-workflow privacy note.** Studio shows a short browser-only note explaining that saved workflows stay in this browser.
- **Local workspace storage.** Browser local storage now also keeps folders and custom API node definitions, with older saved data kept as-is.
- **Docs.** Usage guide explains folders, downloads, shared-computer limits, and why cookies are not used for workflow data.
- Rebuilt the `docs/` browser edition at version 1.6.0.

### Security

- **No cookies for workflow data.** The browser edition does not put workflows, folders, custom API nodes, or tokens in cookies. Cookies are small (about 4 KB), are sent to the web server with every request, and can be read by page scripts. The site is static files with no server, so everything stays in this browser's local storage instead. Folder and custom-node API routes in the server edition require the studio access key, like the other studio routes.

## [1.5.1] - 2026-12-31

### Security

- **Gmail header injection guard.** Gmail Send now rejects line breaks in the To, Cc, and From fields and flattens line breaks in the subject. Untrusted form or chat input that reaches these fields through expressions can no longer add extra email headers.
- **Sensitive query redaction.** Webhook and form trigger runs now save sensitive query parameters (`token`, `key`, `secret`, `api_key`, `password`, `auth`, `session`, `cookie`) as `[redacted]` in run history, like sensitive headers.
- **Content Security Policy for the browser edition.** The GitHub Pages build now includes a CSP meta tag. Scripts load only from the site itself (`'unsafe-eval'` stays allowed for the workflow expression engine), inline and third-party scripts are blocked, and frames and plugins are locked down. This limits the damage from injected scripts and helps protect tokens kept in browser storage.

### Changed

- Rebuilt the `docs/` browser edition at version 1.5.1.

## [1.5.0] - 2026-12-31

### Added

- **31 new app and integration nodes.** The palette now has 60+ node types. New `app.*` nodes call service APIs directly: Google Calendar, iCloud Calendar (CalDAV with an Apple ID app-specific password), Gmail, Google Sheets, Google Drive, Google Tasks, Google Contacts, Microsoft Outlook, Microsoft Teams, Notion, Airtable, Trello, Asana, ClickUp, GitHub, GitLab, Linear, Jira, Stripe, Shopify, HubSpot, Salesforce, Zendesk, Telegram, Twilio, WhatsApp Business, Dropbox, Zoom, Calendly, Open-Meteo Weather, and Hacker News. Open-Meteo and Hacker News need no key. Each node has an operation picker and shows only the settings for that operation.
- **Integration engine.** A shared integration registry in `shared/integrations/` builds the node definitions, and `server/integrations.ts` runs them: URL and query templates, path and body expressions, JSON and form bodies, bearer, header, and basic auth, saved HTTP header connections (`credentialId`), result shaping (one item per record for lists), timeouts, and clear error messages. iCloud Calendar uses CalDAV discovery, REPORT, PUT, and DELETE in `server/icloud-calendar.ts`; Gmail Send builds a MIME message.

### Changed

- **Sponsorship contact.** The Studio button is now **Contact for sponsorship** and opens an email to <kidder797@gmail.com>. README links, `FUNDING.yml`, and docs use the same address.
- **GitHub username.** All links, badges, clone URLs, package metadata, and docs now point to `caydenwolfe/terressamation` and <https://caydenwolfe.github.io/terressamation/>.
- **Guide** node library text now describes the 60+ node catalog including Google Calendar, iCloud Calendar, Gmail, Notion, GitHub, and Stripe.

## [1.4.0] - 2026-12-31

### Added

- **Working browser edition on GitHub Pages.** The published site at <https://caydenwolfe.github.io/terressamation/> is now the real Terressamation studio, not a static preview page. The workflow engine, Demo AI, and a browser-local store run entirely in the visitor's browser, with seeded example workflows and runs on first load. Workflows, runs, version history, and variables save in local storage. A top bar explains what stays local and what needs the server edition.
- **Usage guide.** New [`docs/USAGE.md`](docs/USAGE.md) covers using the studio in the browser, the iPhone Home Screen web clip, browser data, triggers, AI, troubleshooting, and the optional server edition.
- **Browser edition build.** `npm run build:web` typechecks and builds the static browser app into `docs/` with relative paths and hash routing for GitHub Pages.
- **Browser edition tests.** New tests cover the in-browser backend (seeding, template runs, version history, retry, variables, forms, storage errors) and check the browser crypto stand-in against Node's crypto for MD5, SHA-1, SHA-256, SHA-512, and HMAC.

### Changed

- **README refreshed** with the logo, a direct link to the live studio, browser-versus-server comparison, screenshots, and the usage guide in place of the deployment guide.
- **Deployment guide replaced by the usage guide.** `docs/DEPLOYMENT.md` was removed; self-hosting notes now live in `docs/USAGE.md`.
- **Dashboard wording adapts in the browser edition** ("Runs in your browser" instead of "Self-hosted on your machine").
- The web app manifest now uses relative paths so the installable app works from a GitHub Pages sub-path.
- Version bumped to 1.4.0.

### Removed

- The static HTML and CSS preview page in `docs/` (`site.css` and the old launch page) is replaced by the built browser edition.

## [1.3.0] - 2026-12-31

### Added

- **Animated front-page hero.** The Studio headline reveals word by word, the lime highlighter sweeps in behind "Amplify the thinking.", and a small line cycles through real use cases. Motion turns off for visitors who prefer reduced motion.
- **Four new preset workflows** (12 total): Review Responder, Applicant Screener, Bug Report Triage, and Contract Reviewer. Each one runs in Demo AI mode with sample data.
- **Demo AI interview invite.** The Applicant Screener template drafts a short interview invite without an API key.
- **Static GitHub Pages preview.** A plain HTML and CSS launch page in `docs/` with a strict content security policy, no scripts, no forms, and no tracking. Published at <https://caydenwolfe.github.io/terressamation/>.

### Changed

- Version bumped to 1.3.0.

## [1.2.0] - 2026-12-31

### Added

- **Renamed the project to Terressamation.** Brand, logo, package name, environment variables (`TERRESSAMATION_*`), logs, Docker Compose names, API key prefix (`trm_`), docs, and tests use the new name.
- **Mobile support.** Phone and tablet layouts respect notches and the Home indicator (safe-area padding), inputs use 16px text on small screens so iOS Safari does not zoom on focus, and touch controls use `touch-action: manipulation`.
- **iPhone web clip.** Added a web app manifest, Apple touch icon, 192px, 512px, and maskable PNG icons, iOS standalone meta tags, and an `IosInstallHint` tip for iPhone and iPad visitors that can be dismissed. The Guide has a new iPhone web clip card.
- **Repository launch assets.** Added the logo, banner, and social preview in `assets/`, plus `.github/FUNDING.yml` for GitHub Sponsors. Screenshots were regenerated with the new brand and mobile views.
- **README for the public launch:** free n8n alternative pitch, Made by AI section, mobile and web clip guide, sponsor section, and clone instructions.

### Changed

- Version bumped to 1.2.0.
- API keys now start with `trm_`.

### Security

- No security changes in this release. The studio access key, rate limits, CSP, and request guards from 1.1.0 are unchanged.

## [1.1.0] - 2026-12-31

### Added

- **Form Trigger and public form pages.** Define fields as JSON, publish a workflow, and share `/forms/<path>`. Submissions run the workflow and return the configured success response.
- **Chat Trigger and public chat pages.** Share `/chat/<path>` for a lightweight chat page backed by the workflow's AI step.
- **New core nodes:** Date & Time, Crypto, CSV, Sub-workflow, and Respond to Webhook.
- **Webhook header-token auth.** Protect Live webhook endpoints with a configurable header and token.
- **Node-level reliability controls:** retry on fail with max tries and wait time, plus continue on error per node.
- **Workflow error handler setting.** Choose another workflow to run when a workflow execution fails.
- **Workflow version history.** Each save snapshots the previous version; browse and restore snapshots from the builder.
- **Instance variables.** Store shared values on the Variables page and read them with `$vars` in expressions.
- **Public REST API v1 with API keys.** Create, list, and revoke keys on the Developers page; call `/api/v1` with `Authorization: Bearer` or `X-API-Key`.
- **Execution retry.** Re-run an execution with its original trigger input.
- **In-app Guide and keyboard shortcuts panel.** A built-in handbook with a How to use Terressamation walkthrough, node library, n8n feature status, and planned features, plus a `?` shortcuts panel in the builder.
- **Home page updates:** an "Always free" promise band, three open sponsor slots with a sponsor link, and a How to use section that links to the Guide. Add sponsors in `src/lib/sponsors.ts`.
- **Templates gallery additions** for form intake and chat use cases.
- **Self-hosting and community files:** Dockerfile, Docker Compose, GitHub Actions CI, contribution guide, security policy, code of conduct, and project documentation under `docs/`.

### Changed

- Expanded the feature map and README to compare Terressamation with n8n honestly.
- Export sanitization now also removes webhook auth token settings from workflow files.

### Security

- **Studio access key.** Production now locks the studio UI and internal `/api` routes with one shared access key. Set `TERRESSAMATION_ACCESS_KEY` or use the generated `<data folder>/access-key.txt` (mode `600`). The UI shows an unlock screen; development stays open unless a key is set. Public forms, chat, webhooks, `/api/health`, and API v1 keep their own access rules.
- **Request hardening.** Cross-origin writes to studio routes are blocked, public routes and wrong access keys are rate limited, production sends security headers and a strict CSP, sensitive webhook headers are redacted from saved runs, custom response headers are validated, workflows are capped at 300 nodes and 600 connections, and expression objects drop prototype keys.
- API key hashes are compared in constant time, data files are written with mode `600`, and `lastUsedAt` writes are throttled.
- Added tests that exported workflow JSON never contains credential ids, API keys, tokens, or sensitive header/query rows.

## [1.0.0] - 2026-12-31

### Added

- Initial release: MIT-licensed, self-hosted AI workflow studio built with Express, React 19, Vite, and React Flow.
- 25 node types across triggers, AI, logic, data, core, and actions.
- Demo AI offline, Ollama, OpenAI-compatible, and AI Horde providers.
- Visual builder with undo/redo, autosave, run panel, per-step input/output/logs, and live/draft modes.
- Real webhooks and a polling scheduler.
- Encrypted credential vault using AES-256-GCM.
- Six runnable templates with Demo AI quality tests.
- Terressamation JSON and best-effort n8n JSON import/export with secret stripping.
- Studio dashboard, template gallery, run history, connections page, and seeded demo data.
- Self-check harness covering typecheck, unit tests, production build, and production API smoke tests.
