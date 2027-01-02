# REST API reference

Terressamation has two API surfaces:

| Surface | Prefix | Auth | Used by |
| --- | --- | --- | --- |
| Browser API | `/api` | Studio access key when locked (required in production) | Studio UI, internal tools |
| Public API v1 | `/api/v1` | API key | Scripts, CI, other services |

Public trigger endpoints live outside `/api/v1` and have their own rules: `/api/webhooks/<path>`, `/api/forms/<path>`, and `/api/chat/<path>`. `/api/health` and the public trigger routes never need the studio access key.

Base URL for local production: `http://localhost:3000`. In development the UI runs on `:3000` and proxies `/api` to `:3001`. Set `PORT` to change the production port.

## OpenAPI specification

A machine-readable **OpenAPI 3.1** document for REST API v1 is available:

- Hosted site: <https://caydenwolfe.github.io/terressamation/openapi.yaml>
- Self-hosted server: `/openapi.yaml` (for example <http://localhost:3000/openapi.yaml>)
- Source file: [`public/openapi.yaml`](../public/openapi.yaml)

Import it into Postman, Insomnia, Swagger Editor, or any OpenAPI client generator. Set the server URL to your Terressamation base URL (`http://localhost:3000` by default) and add your API key as a Bearer token or `X-API-Key` header. The document covers the public `/api/v1` routes, schemas, scopes, and error responses only; studio and admin routes under `/api` are not included.

## Authentication

### Studio access key

Production requires one shared studio access key for the browser API (`/api`) except `/api/health` and public trigger routes. Set `TERRESSAMATION_ACCESS_KEY`, or use the key generated at `<data folder>/access-key.txt`. Send it as a Bearer token or in the `X-Terressamation-Key` header:

```bash
curl -s http://localhost:3000/api/workflows \
  -H "Authorization: Bearer $TERRESSAMATION_ACCESS_KEY"
```

The Studio UI asks for the key on an unlock screen and keeps it in session storage. `GET /api/session` reports `{ "locked", "unlocked" }` without exposing the key. Development runs open unless `TERRESSAMATION_ACCESS_KEY` is set. Wrong keys are rate limited (8 tries per 5 minutes per client IP), while a correct key still unlocks and resets that counter. Behind a reverse proxy, set `TERRESSAMATION_TRUST_PROXY` so limits use real client IPs.

### API keys

Create an API key on the **Developers** page in Terressamation, or with the internal API (send the studio access key too when the studio is locked):

```bash
curl -s -X POST http://localhost:3000/api/api-keys \
  -H "Authorization: Bearer $TERRESSAMATION_ACCESS_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"name":"CI pipeline","scopes":["read","run"],"expiresInDays":30}'
```

The response contains the new key **once**. Only a hash, a short prefix, the scopes, and the expiry time are stored, so copy the key when it is shown. Keys start with `trm_`.

Each key has one or more **scopes** and an optional **expiry**:

| Field | Values | Meaning |
| --- | --- | --- |
| `scopes` | `read`, `run`, `write` (default all three) | What the key may do on `/api/v1` |
| `expiresInDays` | integer 1–3650, or `null` / omitted | Days until the key expires; omitted means no expiry |

Scope rules:

| Scope | Allows |
| --- | --- |
| `read` | Every `GET` endpoint on `/api/v1` (workflows, executions, templates, nodes, API index) |
| `run` | `POST /api/v1/workflows/:id/run` and `POST /api/v1/executions/:id/retry` |
| `write` | `POST /api/v1/workflows`, `PUT` and `DELETE /api/v1/workflows/:id`, and activate or deactivate |

Scopes are independent: a `run`-only key cannot read workflows, and a `write`-only key cannot run them. Existing keys created before scopes were added keep all three scopes. Expired keys are rejected. The key list returns `scopes` and `expiresAt` (or `null`) with each key's metadata.

Send the key on every `/api/v1` request, using either header:

```bash
curl -s http://localhost:3000/api/v1/workflows \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"
```

```bash
curl -s http://localhost:3000/api/v1/workflows \
  -H "X-API-Key: $TERRESSAMATION_API_KEY"
```

Auth errors:

- Missing or invalid key: `401` with `{"error":"Missing or invalid API key. Create a key under Developers."}`
- Expired key: `401` with `{"error":"This API key has expired."}`
- Key without the required scope: `403` with `{"error":"This API key does not have the \"<scope>\" scope."}` (for example `"run"`)

Keep keys out of source control and logs. Give each script the narrowest scopes it needs, set an expiry when you can, and revoke keys you no longer use.

API keys authenticate `/api/v1` only. They do not unlock the studio UI or internal `/api` routes, and they do not bypass webhook header-token auth, form validation, or Live/draft checks. The server checks the API key and scope before it parses the JSON body, so a missing, invalid, or expired key gets `401` even when the body is malformed or larger than 2 MB.

> **Treat API keys as confidential credentials.** A key can read, change, or run workflows within its scopes, and read run history with `read`. Workflow responses include node configs as saved, including tokens, passwords, URLs, and body text typed directly into node fields. Use saved Connections for secrets instead of typing them into nodes, prefer read-only or short-lived keys for scripts, revoke keys you no longer need, and keep keys out of logs and source control. In the browser edition, local API keys only gate the in-browser `/api/v1` demo routes and the **Try it locally** console; any code running in the same page can call the local backend directly, so local keys are not a security boundary.

## Conventions

- Request and response bodies are JSON. Send `Content-Type: application/json` on requests with a body. Studio API and API v1 request bodies are capped at 2 MB. Public trigger bodies (webhooks, forms, and chat) are capped at 512 KB. Workflows are limited to 300 nodes and 600 connections; imports are limited to 200 nodes and 500 connections, and the app's Import button rejects files over 2 MB.
- API responses send `Cache-Control: no-store`. Production server pages add a Content-Security-Policy with `frame-ancestors 'none'`, plus `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy`.
- State-changing requests to studio routes from another origin are rejected with `403`. Browsers send `Sec-Fetch-Site`: `cross-site` and `same-site` writes are rejected, `same-origin` is accepted. Otherwise the `Origin` scheme and host must match the request `Host` header. `X-Forwarded-Host` is ignored unless `TERRESSAMATION_TRUST_PROXY` is set and the request comes from a trusted proxy.
- IDs are short strings with prefixes such as `wf_`, `exec_`, `node_`, and `ver_`.
- Errors use a JSON object with an `error` string:

```json
{ "error": "Workflow not found." }
```

- Common status codes: `200` OK, `201` Created, `400` Invalid input, `401` Missing, invalid, or expired API key, `403` Missing API key scope or cross-origin write rejected, `404` Not found, `405` Wrong method on a webhook, `413` Body too large, `429` Rate limit reached, `500` Run or server failure.
- Workflow runs execute synchronously in the server process. A run request returns when the run finishes, or when it fails.

## Endpoints

| Method | Path | Required scope | Purpose |
| --- | --- | --- | --- |
| GET | `/api/v1` | `read` | API index and endpoint list |
| GET | `/api/v1/workflows` | `read` | List all workflows |
| POST | `/api/v1/workflows` | `write` | Create a blank workflow, from a template, or from an imported workflow object |
| GET | `/api/v1/workflows/:id` | `read` | Get one workflow |
| PUT | `/api/v1/workflows/:id` | `write` | Update a workflow |
| DELETE | `/api/v1/workflows/:id` | `write` | Delete a workflow and its runs |
| POST | `/api/v1/workflows/:id/activate` | `write` | Publish (make Live) |
| POST | `/api/v1/workflows/:id/deactivate` | `write` | Move to draft (pause triggers) |
| POST | `/api/v1/workflows/:id/run` | `run` | Run a workflow synchronously |
| GET | `/api/v1/executions` | `read` | List execution summaries |
| GET | `/api/v1/executions/:id` | `read` | Get one execution with steps and data |
| POST | `/api/v1/executions/:id/retry` | `run` | Retry a run with its saved trigger input |
| GET | `/api/v1/templates` | `read` | List built-in templates |
| GET | `/api/v1/nodes` | `read` | List node type definitions, fields, and defaults |

Every endpoint can return `401` for a missing, invalid, or expired key, `403` for a missing scope, and `429` when the rate limit is reached.

Additional internal routes used by the UI (no API key): `/api/workflows`, `/api/executions`, `/api/credentials`, `/api/variables`, `/api/api-keys`, and the public trigger routes below. They may change without notice; prefer `/api/v1` for scripts.

### Workflows

#### List workflows

```bash
curl -s http://localhost:3000/api/v1/workflows \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"
```

Returns `{ "workflows": [ ... ] }`. Each workflow includes `id`, `name`, `description`, `nodes`, `edges`, `active`, `tags`, `settings`, `createdAt`, and `updatedAt`. Node configs are returned as saved: tokens, passwords, URLs, and body text typed directly into nodes appear in the response. Use saved Connections for secrets, and treat API keys and workflow responses as confidential.

#### Get a workflow

```bash
curl -s http://localhost:3000/api/v1/workflows/wf_abc123 \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"
```

Returns `{ "workflow": { ... } }`, or `404` if it does not exist.

#### Create a workflow

Create a blank workflow with a Manual Trigger:

```bash
curl -s -X POST http://localhost:3000/api/v1/workflows \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"name":"My workflow","description":"Created by script"}'
```

Create from a template:

```bash
curl -s -X POST http://localhost:3000/api/v1/workflows \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"templateId":"support-triage","name":"Support copy"}'
```

Create from a full workflow object:

```json
{
  "name": "Echo",
  "workflow": {
    "name": "Echo",
    "description": "Echoes a message",
    "nodes": [
      {
        "id": "start",
        "type": "trigger.manual",
        "name": "Start",
        "position": { "x": 0, "y": 0 },
        "config": { "samplePayload": "{\"message\":\"Hello\"}" }
      }
    ],
    "edges": []
  }
}
```

Imported workflows are always created as drafts (`active: false`). They never run automatically.

#### Update a workflow

```bash
curl -s -X PUT http://localhost:3000/api/v1/workflows/wf_abc123 \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"description":"Updated by script"}'
```

Accepts any of `name`, `description`, `nodes`, `edges`, `active`, `tags`, and `settings`. Unknown fields are ignored. Nodes need a `type`; edges need `source` and `target`.

`settings` supports:

| Field | Values | Meaning |
| --- | --- | --- |
| `errorMode` | `stop` (default) or `continue` | Stop on first failing step, or continue with an `error` field on items |
| `errorWorkflowId` | workflow id | Run this workflow when this workflow fails |
| `timezone` | IANA name | Timezone used for daily and cron schedule triggers; blank uses the local timezone |

Each save also records the previous state in version history.

#### Delete a workflow

```bash
curl -s -X DELETE http://localhost:3000/api/v1/workflows/wf_abc123 \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"
```

Deletes the workflow, its version history, and its executions. Returns `{ "ok": true }`.

#### Activate and deactivate

```bash
curl -s -X POST http://localhost:3000/api/v1/workflows/wf_abc123/activate \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"

curl -s -X POST http://localhost:3000/api/v1/workflows/wf_abc123/deactivate \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"
```

Activation enables webhooks, forms, chat, and schedules while the server is running. Deactivation pauses them; manual and API runs still work.

#### Run a workflow

```bash
curl -s -X POST http://localhost:3000/api/v1/workflows/wf_abc123/run \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"triggerData":{"message":"Hello from the API"}}'
```

Body fields (all optional):

| Field | Type | Meaning |
| --- | --- | --- |
| `triggerData` | object | Input for the run. Manual triggers receive it directly; webhook triggers wrap it as a request |

The public v1 run route accepts only `triggerData`. The Studio's internal run route also accepts `startNodeId` and `triggerNodeId` to start at a selected step; those fields are not used by `/api/v1/workflows/:id/run`.

Returns `{ "execution": { ... } }` with `status` (`success` or `error`), `steps`, `output`, `durationMs`, and `error` when the run fails. A failed workflow run returns `200` with `execution.status === "error"`; an invalid request returns `400`.

### Executions

#### List executions

```bash
curl -s "http://localhost:3000/api/v1/executions?status=error&limit=20" \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"
```

Query parameters:

| Parameter | Values | Meaning |
| --- | --- | --- |
| `status` | `success`, `error` | Filter by status |
| `mode` | `manual`, `webhook`, `schedule`, `form`, `chat`, `error`, `test` | Filter by trigger |
| `workflowId` | workflow id | Only runs of one workflow |
| `q` | text | Search workflow name, errors, steps, inputs, and outputs |
| `limit` | 1–200 (default 50) | Maximum rows |

Returns `{ "executions": [ ... ] }` summaries without step payloads.

#### Get an execution

```bash
curl -s http://localhost:3000/api/v1/executions/exec_abc123 \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"
```

Returns `{ "execution": { ... } }`. Each step has `nodeId`, `nodeName`, `nodeType`, `status`, `startedAt`, `finishedAt`, `durationMs`, `input` items, `output` by handle, optional `logs`, `error`, and `attempts`.

Execution content can contain sensitive business data. Treat API keys and run data as confidential.

#### Retry an execution

```bash
curl -s -X POST http://localhost:3000/api/v1/executions/exec_abc123/retry \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"
```

Runs the same workflow again with the saved trigger input from the original execution. The new execution includes `retriedFrom` set to the original execution id. Saved input never includes request headers. If the original workflow was deleted, the route returns `404`. The internal route `POST /api/executions/:id/retry` does the same for the browser UI.

### Templates and nodes

```bash
curl -s http://localhost:3000/api/v1/templates \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"

curl -s http://localhost:3000/api/v1/nodes \
  -H "Authorization: Bearer $TERRESSAMATION_API_KEY"
```

`templates` returns template metadata and graph blueprints. `nodes` returns the node catalog: type, label, category, description, inputs, outputs, fields, defaults, and aliases.

## API key management

Key management uses the internal `/api` routes. Use the Developers page in the browser, or these endpoints:

| Method | Path | Body | Purpose |
| --- | --- | --- | --- |
| GET | `/api/api-keys` | — | List key metadata with `scopes` and `expiresAt` (never the secret) |
| POST | `/api/api-keys` | `{ "name": "CI", "scopes": ["read"], "expiresInDays": 30 }` | Create a key; secret returned once |
| DELETE | `/api/api-keys/:id` | — | Revoke a key |

`scopes` defaults to all three scopes (`read`, `run`, `write`) and must contain at least one of them. `expiresInDays` is optional; omit it or send `null` for a key that does not expire. A workspace can hold at most 20 API keys.

```bash
curl -s http://localhost:3000/api/api-keys \
  -H "Authorization: Bearer $TERRESSAMATION_ACCESS_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"name":"CI pipeline","scopes":["read","run"],"expiresInDays":30}'
```

## Public trigger routes

These routes are meant for callers outside Terressamation. Workflows must be **Live**.

### Webhooks

```text
ANY|GET|POST|PUT|PATCH|DELETE /api/webhooks/<path>
```

- Request JSON arrives in the trigger as `{ body, query, headers, method }`. Sensitive headers and query parameters (names such as `Authorization`, `Cookie`, API-key headers, the configured webhook auth header, `token`, `key`, `secret`, `password`, `signature`, `session`, and similar) are stored as `[redacted]` in run history.
- If the Webhook Trigger has header-token auth enabled, the caller must send the configured header and token; otherwise Terressamation returns `401`.
- Unknown path: `404`. Wrong method: `405`.
- On success: `200` with `{ ok, executionId, workflow, durationMs, output }`. A failed run returns `500` with `{ ok: false, executionId, workflow, durationMs, error: "The webhook workflow failed." }`. Full error details stay in the studio run record, not in the public response. If the request itself cannot be processed (for example, a size limit or unexpected server error), the response is a generic `500` error.
- If the workflow has a **Respond to Webhook** step, its configured status, headers, and body are returned instead. Once headers are sent, Terressamation cannot change them, so response nodes should run last.
- CORS is open (`Access-Control-Allow-Origin: *`) for browser callers. CORS preflight for a Live webhook also allows the custom auth header name and the custom HMAC signature header name configured on that webhook, in addition to the default headers (`Content-Type`, `Authorization`, `X-API-Key`, `X-Webhook-Token`, and `X-Terressamation-Signature`).

```bash
curl -s -X POST http://localhost:3000/api/webhooks/support-triage \
  -H 'Content-Type: application/json' \
  -d '{"customer":"Jordan Lee","subject":"Charged twice","message":"I was charged twice and my team is locked out. This is urgent."}'
```

### Forms

```text
GET  /api/forms/<path>   form definition for the hosted page
POST /api/forms/<path>   submit a form
```

`GET` returns `{ "form": { path, title, description, fields, submitLabel, successMessage, workflowName } }`, or `404` if no Live workflow uses that path. `POST` accepts a flat JSON object of field values such as `{ "name": "Maya", "email": "maya@example.com", "message": "Hello" }`. Required fields, email shape, number values, and select options are validated; problems return `400` with an `error` string. On success returns `{ ok: true, executionId, message }`, where `message` is the configured success message. If the workflow uses Respond to Webhook, its status code is used and its JSON body fields are merged into the response after `ok` and `executionId`; a text or non-object body is returned in `message` or `data`. A failed workflow returns `500` with `{ ok: false, error: "The form could not be processed.", executionId }`. Full error details stay in the studio run record, not in the public response. The hosted page is at `/forms/<path>`.

### Chat

```text
GET  /api/chat/<path>    chat page metadata
POST /api/chat/<path>    send a message
```

`POST` accepts `{ "message": "Hello", "sessionId": "optional-id", "history": [{ "role": "user", "content": "..." }] }`. The Chat Trigger receives `{ message, sessionId, history }`; when `sessionId` is omitted Terressamation creates one, and history is trimmed to the last 20 entries. Returns `{ ok: true, reply, sessionId, executionId }`. The reply comes from a Respond to Webhook body when present, otherwise from the workflow's final output: the first non-empty string found in `reply`, `text`, `answer`, `message`, `output`, `summary`, or `translation`, falling back to a short default sentence. If the workflow fails, the route returns `500` with `{ ok: false, error: "The chat workflow failed.", executionId }`; full error details stay in the studio run record. Empty messages return `400`; inactive paths return `404`. The hosted page is at `/chat/<path>`.

```bash
curl -s -X POST http://localhost:3000/api/chat/concierge \
  -H 'Content-Type: application/json' \
  -d '{"message":"How do I start?"}'
```

### Health

```bash
curl -s http://localhost:3000/api/health
```

Returns `{ "ok": true, "service": "terressamation", "version": "...", "time": "..." }`. No key is needed. Use it for liveness checks.

## Limits and behavior notes

- Runs are synchronous and limited by the node timeouts (HTTP 20 s default, up to 120 s; wait up to 60 s). Server or proxy request timeouts must be longer than the longest run you start over HTTP.
- **Outbound requests.** HTTP Request, Custom API, integration, webhook, and AI nodes allow only `http://` and `https://` URLs and reject URLs with embedded usernames or passwords. Cloud metadata and link-local addresses are always blocked. Loopback and private network addresses (for example `localhost`, `127.0.0.1`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, and local hostnames) are blocked by default. Set `TERRESSAMATION_ALLOW_PRIVATE_NETWORK=1` on the server (or `VITE_TERRESSAMATION_ALLOW_PRIVATE_NETWORK=1` in a browser build) to allow local services such as Ollama or LAN APIs. When the server resolves a host name, every DNS answer is checked, and a DNS failure, empty answer, or timeout blocks the request. IPv4-embedded IPv6 transition addresses (mapped, compatible, NAT64, 6to4, and Teredo) are checked against the same blocked ranges or rejected. Redirects are re-checked and capped at 5. Timeouts cover the whole response body, and response bodies are capped at 10 MB. URL usernames, passwords, and query values are removed from error text. iCloud Calendar only calls `https://*.icloud.com` hosts.
- Wait is an in-process pause; it does not park and resume a run later.
- Trigger data stored for execution retry does not include request headers.
- Sub-workflow calls are limited to 4 levels deep.
- Workflow execution history keeps the latest 500 runs; workflow versions keep the latest 30 per workflow.
- Rate limits apply in memory per client IP and reset on restart: 900 API requests/min overall, 120 webhook requests/min, 60 form requests/min, 30 chat messages/min, 300 API v1 requests/min, and 8 wrong access-key tries per 5 minutes. Over a limit returns `429` with `Retry-After`. A correct access key still unlocks the studio and resets the wrong-key counter for that client. Behind a reverse proxy, set `TERRESSAMATION_TRUST_PROXY` to the proxy hop count or trusted proxy addresses (for example `1` or `127.0.0.1`) so limits use real client IPs; leave it unset when clients connect directly, because `X-Forwarded-*` headers are not trusted by default. Use a reverse proxy for stricter public limits.
- API v1 is versioned by path; breaking changes would use `/api/v2`.
