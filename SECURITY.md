# Security Policy

Terressamation is self-hosted automation software. It stores credentials, runs arbitrary JavaScript in its Code node, and accepts traffic from webhooks, forms, and chat pages. We take reports seriously and ask you to disclose them privately.

## Supported versions

| Version | Supported |
| --- | --- |
| Latest `main` / 1.x | Yes |
| Older releases | Best effort |

Security fixes land on `main` first. There are no backports or long-term support branches yet.

## Report a vulnerability privately

**Do not open a public issue, pull request, or discussion for a suspected vulnerability.**

Use GitHub's private vulnerability reporting for this repository:

1. Open the **Security** tab.
2. Choose **Report a vulnerability**.
3. Describe the issue with enough detail to reproduce it.

If private reporting is not available to you, contact the maintainers listed on the repository profile without sharing exploit details in public.

Please include:

- A clear summary and impact.
- Steps to reproduce or a minimal proof of concept.
- Affected version or commit.
- Any setup details that matter (deployment mode, reverse proxy, configuration).
- How you would like to be credited, if at all.

## What to expect

Terressamation is maintained on a best-effort basis. We aim to acknowledge reports within a few days, confirm the issue, and agree on a disclosure timeline. We do not offer a bug bounty or a guaranteed response time. Please give us a reasonable window to ship a fix before publishing details. The hosted site also publishes contact details in [`/.well-known/security.txt`](https://caydenwolfe.github.io/terressamation/.well-known/security.txt) and `/security.txt`.

## In scope

- Credential vault and encryption (`TERRESSAMATION_ENCRYPTION_KEY`, `.data/secret.key`, stored credentials).
- Masked credential metadata leaking secret values through API responses.
- Export sanitization: secrets, credential ids, webhook URLs, or sensitive header/query/URL rows appearing in exported workflow JSON, beyond the documented free-text fields that are exported as written.
- Webhook header-token authentication bypass, timing issues, or token comparison flaws.
- Studio access-key bypass, wrong-key rate limit bypass, cross-origin write / CSRF bypass on studio routes, or sensitive webhook headers or query values appearing in saved runs.
- Public webhook, form, or chat responses leaking raw internal errors, stack details, or unredacted secrets.
- Outbound request guard bypass: reaching cloud metadata or link-local hosts, reaching loopback or private hosts without explicit opt-in, bypassing redirect or DNS checks, or bypassing timeout and response size limits.
- API key storage, key verification, or bypass of `/api/v1` authentication.
- Browser-edition local data isolation: secrets leaking through a list response, an export, a public trigger route, or a local tester, or local API keys working without a valid key.
- Arbitrary file read/write or path traversal through API routes, imports, data directory handling, or static serving.
- Expression evaluation escaping its intended workflow context, reaching Node or browser globals, running dynamic code, or accessing blocked prototype properties.
- Stored or reflected cross-site scripting in the UI, form pages, chat pages, or API responses.
- Clickjacking protection gaps or missing security headers on the server edition.
- Import limit bypass: oversized, deeply nested, or prototype-key workflow files, or reserved custom field keys.
- Dependency vulnerabilities with a realistic path to exploitation.

## Out of scope by design

These are known limits of the current single-user, local-first design. Reports about them are still welcome as hardening suggestions, but they are not treated as vulnerabilities unless they bypass an existing control.

- **One shared studio access key, not full user management.** Production requires the key for the studio UI and internal `/api` routes (including workflows, folders, and custom API nodes), but there are no per-user accounts, roles, teams, SSO, MFA, or audit log yet. Anyone with the key can edit workflows, run Code nodes, and change settings. Development mode is open unless `TERRESSAMATION_ACCESS_KEY` is set, and `TERRESSAMATION_ALLOW_OPEN=true` explicitly opens production. Do not expose the development server.
- **Code node executes trusted JavaScript in-process.** It is not sandboxed. Expressions are different: they run in a safe interpreter with no dynamic code. On the server, Code runs with the server process's privileges. In the browser edition, Code runs in the page and can read data in this browser's storage and contact other sites. Workflows that contain Code steps need trust confirmation before import; still, only run workflows from people you trust.
- **Public form, chat, and webhook endpoints are open by design** when a workflow is Live, except for optional webhook header-token auth. They are intended to be shared; links can expire, cap submissions, or be revoked and rotated, but trigger paths are still a bearer secret, so use unguessable paths and network controls where needed. Failed public runs return a generic error and an execution ID; full error details stay in the studio run record.
- **Outbound HTTP blocks metadata and private networks by default.** Only http/https URLs are allowed, and URLs with embedded usernames or passwords are rejected. Cloud metadata and link-local addresses are always blocked. Loopback and private networks are blocked unless `TERRESSAMATION_ALLOW_PRIVATE_NETWORK=1` is set on the server (or `VITE_TERRESSAMATION_ALLOW_PRIVATE_NETWORK=1` for a browser build). Server DNS answers and redirects (maximum 5) are re-checked; if a DNS lookup fails, returns no answers, or times out, the request is blocked. IPv4-embedded IPv6 transition forms (mapped, compatible, NAT64, 6to4, and Teredo) are checked against the same blocked ranges or rejected. Timeouts cover the whole response body, response bodies are capped at 10 MB, and URL credentials and query values are removed from error text. When an operator enables private networking, workflows can reach services on that network; that is the operator's choice. iCloud Calendar only calls `https://*.icloud.com` hosts. DNS is checked just before the request, so a small DNS-rebinding window remains between that check and the connection.
- **Tokens typed into node fields or ordinary fields** (integration tokens, custom API node tokens and passwords, API keys, URLs, bodies, prompts, Slack or Discord webhook URLs, Code nodes) remain in workflow config and in the data folder. Exports scrub secret-named fields, sensitive header and query rows, webhook URLs, sensitive URL values, and detectable literal secrets in custom API node templates, but free-text fields such as code, notes, prompts, and arbitrary body text are exported as written. Anyone with the studio access key or an API key can read workflows through the API, including tokens typed into node fields; API keys are workspace-admin level and can read and change every workflow. Use Connections for secrets you want encrypted at rest. In the browser edition, saved provider keys and API keys are also local: connections stay in this browser's local storage (masked in API responses and omitted from exports, but not passcode-encrypted), and API keys are stored only as SHA-256 hashes.
- **Browser edition has no accounts or server-side controls.** All data, including saved provider keys, API key hashes, run history, local form and chat replies, and schedule state, lives in the browser profile on that device. Anyone who can use the same browser profile can open the site and read or change it. Local storage is shared across every site served from the same GitHub Pages account origin (`https://<account>.github.io`), so another page under the same GitHub account could read this site's storage. For stronger isolation, use separate browser profiles, avoid production keys in the browser edition, run the server edition, or host the browser build on a dedicated custom domain. Version history keeps full copies of earlier workflows, including old tokens or URLs typed in node fields, until overwritten, deleted, or cleared. Imported workflows can contain Code steps that run unsandboxed in the page and can read browser storage; workflows with Code steps need trust confirmation before import. Draft workflows and wrong trigger paths or methods cannot be called through the local routes; local `/api/v1` requests need a valid local API key; sensitive headers and query values are redacted in saved runs. The browser edition sets no cookies for work data.
- **Development-only dependency advisories.** `npm audit --omit=dev` reports no known vulnerabilities in production dependencies, and CI runs that check. Dev-only test tools such as Vitest may have advisories tracked by Dependabot; they are not part of the static browser build or the server runtime. A report about a reachable production path is still in scope.
- **Local data folder access.** An attacker who can read `TERRESSAMATION_DATA_DIR` and the encryption key can decrypt saved credentials. Protect the volume and the key with OS or container permissions and backups.
- **Social engineering, denial of service from an authenticated operator, and third-party AI providers' handling of prompts.**

## Built-in security controls

- **Expressions:** `server/expression.ts` uses a safe interpreter, not `eval` or `new Function`. It allows lookups, literals, operators, and pure string, array, and number helpers only. It reads own properties, blocks `constructor`, `__proto__`, `prototype`, `caller`, `callee`, and similar names, and enforces limits on length, tokens, syntax depth, string and array sizes, and steps.
- **Outbound requests:** `shared/outbound-url.ts` and `server/outbound.ts` enforce the outbound policy for HTTP, Custom API, integration, webhook, and AI requests. They block cloud metadata and link-local addresses always, require `TERRESSAMATION_ALLOW_PRIVATE_NETWORK=1` for loopback and private networks, check server DNS answers, re-check every redirect, stop after 5 redirects, keep the timeout active while reading the body, cap responses at 10 MB, and redact URL credentials and query values in errors.
- **API auth before body parsing:** `/api/v1` checks the API key and scope before the JSON body parser runs. Missing, invalid, or expired keys get `401` before the body is read or size-checked; valid keys still get `400` for malformed JSON and `413` for bodies over 2 MB.
- **Custom webhook headers in CORS preflight:** `OPTIONS /api/webhooks/<path>` allows the base headers plus the custom auth header name and HMAC signature header name configured on Live webhook triggers for that path. Invalid header names are ignored.
- **Public trigger errors:** failed webhook, form, and chat runs return a generic message plus `executionId`. Full error text and output stay in the studio run record. Respond-to-Webhook custom responses still return what the workflow author configured.
- **Public trigger links:** form, chat, and webhook triggers support optional expiry, manual revocation (HTTP 410 `This link has been revoked.` until restored), and rotation to a new random `form-`/`chat-`/`hook-` path from the trigger card; old paths return 404 after rotation. Revocation is checked before webhook auth and method checks, is logged in the Webhook log as `revoked`, and applies to both editions. Counters stay keyed by workflow and node, so rotation does not reset expiry, limits, or used counts.
- **Exports and imports:** exports scrub secret-named fields, sensitive header/query rows, webhook URLs, sensitive URL values, and detectable literal secrets in custom API templates; free-text fields stay as written. The app caps imports at 2 MB and asks for trust confirmation before importing a workflow with Code steps; the parser rejects files over 5 MB, more than 200 nodes or 500 connections, nesting deeper than 64 levels, and reserved field keys such as `__proto__`.
- **Studio, rate limits, and proxies:** wrong access keys are limited to 8 tries per 5 minutes per client IP, while a correct key still unlocks and resets the counter. State-changing studio requests must pass a same-origin check on scheme and host (or `Sec-Fetch-Site: same-origin`). `X-Forwarded-*` headers are trusted only when `TERRESSAMATION_TRUST_PROXY` is set for a trusted proxy.
- **Headers and framing:** the server edition sends `frame-ancestors 'none'` in its CSP, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Strict-Transport-Security` (`includeSubDomains` only when `TERRESSAMATION_HSTS_INCLUDE_SUBDOMAINS=1`), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`. GitHub Pages cannot send response headers, so the static browser edition adds a referrer meta tag, a strict CSP meta tag, and a frame-bust script as best-effort clickjacking protection. The script hides the app in a frame, tries to open it at the top level, and shows a plain notice if the browser blocks that.
- **Development server:** `npm run dev` binds the Vite web server and the API to `127.0.0.1` by default. Set `TERRESSAMATION_DEV_HOST` only when you need LAN or preview access to the web server, and `API_HOST` only when the dev API must listen on another address. Vite denies `.data`, data files, `.env*`, `.git`, and key or certificate files, and preview host names are allowed only through `PREVIEW_HOSTNAME` or `__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS`.

## Hardening checklist for operators

- Keep the studio access key private. Set `TERRESSAMATION_ACCESS_KEY` or use the generated `access-key.txt` (mode `600`) in the data folder. Do not set `TERRESSAMATION_ALLOW_OPEN` unless you really mean to run production with an open studio API.
- Never expose the development server (`npm run dev`) to the internet. The web server and API bind `127.0.0.1` by default and Vite blocks `.data`, data files, `.env*`, and key files, but the API is open unless `TERRESSAMATION_ACCESS_KEY` is set. Set `TERRESSAMATION_DEV_HOST` or `API_HOST` only when you deliberately need LAN or preview access, and set `PREVIEW_HOSTNAME` only for host names you control.
- Browser edition: tokens typed into integration node fields, custom API node tokens, basic-auth passwords, and saved provider keys (Ollama, OpenAI-compatible, HTTP headers) stay in this browser's local storage. Saved provider keys are masked in the app but are not passcode-encrypted. Do not use production keys there; use the server edition with encrypted Connections instead.
- Browser edition: workflows, runs, folders, custom API node definitions, saved connections, API key hashes, form replies, chat messages, and schedule state use local storage, not cookies. Local storage is isolated per browser profile, not per person: anyone who can use the same browser profile on that device can open the site and read the data. Local storage is also shared with every other site under the same GitHub Pages account origin (`https://<account>.github.io`). Use separate browser profiles on shared computers, avoid production keys, run the server edition behind its access key, or host the browser build on a dedicated custom domain for stronger isolation.
- Browser edition: local API keys are stored only as SHA-256 hashes and work only with the in-browser `/api/v1` routes and the **Try it locally** console. Local webhook tester, form, and chat routes only run active workflows with a matching path and method. Unrelated workflows, credentials, and API key hashes are not reachable through those routes.
- Browser edition exports keep custom API node definitions (`customDef`), scrub secret-named fields and sensitive header, query, webhook URL, URL, and custom-template secrets where detectable, but write free-text fields such as Code steps, notes, prompts, URLs, and body text as they are. Keep secrets in Connections or node auth fields and review every export before sharing it. Only import workflows from sources you trust: the importer rejects files over 2 MB, asks for confirmation when a workflow contains Code steps, and runs those Code steps unsandboxed in the page.
- Server edition: folders and custom API node definitions are stored in `folders.json` and `custom-nodes.json` in the data folder. They use the same studio access key as workflows; anyone with the key can read or change them.
- Run Terressamation on `127.0.0.1` or a private network. The app listens on `0.0.0.0` by default so containers work; use firewall rules, Docker network settings, or a reverse proxy to restrict access.
- Put an authenticating proxy (for example Caddy, Nginx, or an identity-aware proxy) in front of the app and terminate TLS there when you need per-user accounts, SSO, or an extra layer beyond the studio access key. Set `TERRESSAMATION_TRUST_PROXY` to the proxy hop count or trusted proxy addresses (for example `1` or `127.0.0.1`) so rate limits use real client IPs; leave it unset when clients connect directly.
- Keep `TERRESSAMATION_ALLOW_PRIVATE_NETWORK` off unless you need local Ollama or LAN services. When it is on, workflows can reach loopback and private network hosts on that server. Cloud metadata and link-local addresses stay blocked either way.
- Report security issues privately as described above. The hosted site publishes `/.well-known/security.txt` and `/security.txt` with the security contact and policy link.
- Set `TERRESSAMATION_ENCRYPTION_KEY` to a long random value and keep it out of version control. Back it up separately from the data volume. If you use a generated `access-key.txt`, back that up too, or set `TERRESSAMATION_ACCESS_KEY` so the key survives restarts.
- Restrict network egress from the container or host if workflows process untrusted input.
- Keep the host, Node.js, and dependencies patched. Review `npm audit` and Dependabot alerts; CI runs `npm audit --omit=dev --audit-level=high` and Dependabot covers npm packages and GitHub Actions.
- Back up `TERRESSAMATION_DATA_DIR`, and test restoring it.
- Revoke API keys that are no longer used. Use one key per integration.
- Use header-token auth on webhooks. Treat form and chat paths as public links, and set expiry, submission caps, or revoke and rotate links you no longer want to accept traffic.

## Automated isolation checks

The test suite covers the privacy claims above:

- `tests/browser-local-demo.test.ts` checks browser credentials, API keys, local webhooks, forms, chat, schedules, and API v1: secrets are masked in responses, API key storage holds only a hash, and wrong keys, draft workflows, wrong methods, and bad webhook tokens are rejected.
- `tests/backend-isolation.test.ts` checks that local browser API calls make no network requests, that browser code does not use `document.cookie`, that the browser storage key does not appear in server code, that public trigger routes never return secrets, and that studio routes reject requests without the access key.
- `tests/expression-security.test.ts` checks that expressions cannot run code, reach globals or prototypes, call functions stored in data, read getters, or exceed size, depth, and step limits; it also checks the expression module contains no dynamic code generation.
- `tests/outbound-security.test.ts` checks metadata and private-network blocking plus opt-in, DNS checks, redirect re-validation and limits, body timeouts and size caps, URL redaction, node enforcement across HTTP/custom/integration/AI/webhooks, and the iCloud host allowlist.
- `tests/import-export-security.test.ts` checks export scrubbing for secrets, custom definitions, webhook URLs, and URL credentials; import size, node, edge, depth, and dangerous-key limits; and reserved custom field keys.
- `tests/public-link-revocation.test.ts` checks that revoked form, chat, and webhook links return HTTP 410 in both editions, webhook attempts are logged with outcome `revoked`, restored links work again, rotation makes old paths return 404 while keeping expiry, limits, and used counts, and Try-it links skip revoked triggers.
- `tests/security.test.ts` and `tests/server-security.test.ts` check server access-key enforcement, wrong-key limits with correct-key unlock, origin checks, API key verification, generic public trigger errors, trusted proxy handling, security headers, and sensitive-name redaction.
- `tests/api.test.ts`, `tests/browser-local-demo.test.ts`, and the newer client/platform checks cover the REST API, local browser routes, save-cookie isolation, and build hardening.
- `node scripts/self-check.mjs` runs typecheck, all tests, the production build, and the production smoke test before a release. CI also runs `npm audit --omit=dev --audit-level=high`, the self-check, and a clean browser web build with its CSP and asset checks.

## Safe harbor

We will not pursue or support legal action against researchers who act in good faith, avoid privacy violations and service disruption, only test accounts and data they own or have permission to use, and give us reasonable time to fix the issue before disclosure.
