import type {
  Condition,
  ConditionOperator,
  CustomNodeDef,
  CustomNodeFieldDef,
  NodeTypeDef,
  Workflow,
  WorkflowEdge,
  WorkflowInput,
  WorkflowNode,
} from '../../shared/types';
import { defaultConfigFor, getNodeOutputs, getNodeType, newId } from '../../shared/catalog';
import { customNodeTypeDef, normalizeCustomNodeInput } from '../../shared/custom-nodes';
import { getIntegrationDef } from '../../shared/integrations/index';
import { normalizePinnedData } from '../../shared/pin-data';
import { normalizeLocaleTag, parseWorkflowLocaleSetting } from '../../shared/locale';
export { scanExportedSecrets, type ExportSecretFinding } from '../../shared/export-secrets';

/** Resolve a node definition, including definitions embedded in custom API nodes. */
function nodeTypeDef(node: WorkflowNode): NodeTypeDef | undefined {
  return node.customDef ? customNodeTypeDef(node.customDef) : getNodeType(node.type);
}

/** Field keys the catalog marks as secret for this node, such as tokens and basic-auth usernames. */
function secretFieldKeys(node: WorkflowNode): Set<string> | undefined {
  const keys = new Set((nodeTypeDef(node)?.fields ?? []).filter((field) => field.secret).map((field) => field.key));
  return keys.size > 0 ? keys : undefined;
}

/** True when a config value is an expression, so it holds no literal secret. */
function isExpressionValue(value: string): boolean {
  return /\{\{[\s\S]*\}\}/.test(value);
}

/* ------------------------------- Public types ------------------------------ */

export type WorkflowFileFormat = 'terressamation' | 'n8n';

export interface ImportedWorkflow {
  workflow: Partial<WorkflowInput> & { name: string };
  source: WorkflowFileFormat | 'unknown';
  warnings: string[];
}

export interface N8nConnection {
  node: string;
  type: 'main';
  index: number;
}

export interface N8nNodeJson {
  parameters: Record<string, unknown>;
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  notes?: string;
  disabled?: boolean;
  /** Native n8n error handling: stopWorkflow, continueRegularOutput, or continueErrorOutput. */
  onError?: 'stopWorkflow' | 'continueRegularOutput' | 'continueErrorOutput';
  retryOnFail?: boolean;
  maxTries?: number;
  waitBetweenTries?: number;
}

export interface N8nWorkflowJson {
  name: string;
  nodes: N8nNodeJson[];
  connections: Record<string, { main?: N8nConnection[][] }>;
  settings: { executionOrder: 'v1' };
  pinData: Record<string, Array<{ json: Record<string, unknown> }>>;
  active: false;
  meta: {
    templateCredsSetupCompleted: boolean;
    /** Round-trip metadata for Terressamation. Standard n8n ignores unknown meta keys. */
    terressamation?: {
      version: 1;
      settings?: { locale?: string };
      nodes: Record<
        string,
        {
          type: string;
          config: Record<string, unknown>;
          notes?: string;
          disabled?: boolean;
          settings?: Record<string, unknown>;
          pinnedData?: unknown;
        }
      >;
    };
  };
}

/* --------------------------------- Helpers -------------------------------- */

type Dict = Record<string, unknown>;

function isRecord(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function rec(value: unknown): Dict {
  return isRecord(value) ? value : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function str(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value;
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

function num(value: unknown, fallback = 0): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function pad2(value: number): string {
  return String(Math.min(59, Math.max(0, Math.round(value)))).padStart(2, '0');
}

function n8nUuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${newId('n8n')}-0000-4000-8000-${Date.now().toString(16).padStart(12, '0').slice(-12)}`;
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_IMPORT_DEPTH = 64;
const MAX_IMPORT_NODES = 200;
const MAX_IMPORT_EDGES = 500;
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

function safeSet(target: Dict, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

function compactName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Names that can hold credentials in workflow config. `auth` and `authHeader` are mode/header names, not secrets. */
function isSecretKeyName(key: string): boolean {
  const compact = compactName(key);
  if (!compact) return false;
  if (DANGEROUS_KEYS.has(key)) return true;
  if (
    /secret|password|passwd|passcode|passphrase|credential|apikey|authkey|clientkey|consumerkey|privatekey|accesskey|signingkey|encryptionkey|masterkey|licensekey|servicekey|subscriptionkey|sessionkey|sharedkey|accountkey|storagekey/.test(
      compact,
    )
  ) {
    return true;
  }
  if (/authtoken|accesstoken|refreshtoken|idtoken|bearertoken|sessiontoken|oauthtoken/.test(compact)) return true;
  if (compact === 'token' || compact === 'pwd' || compact.endsWith('pwd')) return true;
  if (compact.endsWith('token') && !compact.endsWith('tokens')) return true;
  if (/^(authorization|proxyauthorization|cookie|setcookie|bearer)$/.test(compact)) return true;
  if (/webhookurl|webhookuri/.test(compact)) return true;
  return false;
}

/** Header rows or objects typed into a request can carry credentials. */
function isSensitiveHeaderName(name: string): boolean {
  const compact = compactName(name);
  if (!compact) return false;
  if (/^(authorization|proxyauthorization|cookie|setcookie|xapikey|apikey|basicauth)$/.test(compact)) return true;
  if (/^(xauth|xaccess|xapi)/.test(compact) && /(key|token|secret|auth|signature)/.test(compact)) return true;
  if (/^x-/.test(name.trim().toLowerCase()) && /(key|token|secret|auth|signature)/.test(compact)) return true;
  return false;
}

/** Query parameter names that can carry credentials, including common short names. */
function isSensitiveQueryName(name: string): boolean {
  const compact = compactName(name);
  if (!compact) return false;
  if (
    compact === 'key' ||
    compact === 'code' ||
    compact === 'sig' ||
    compact === 'signature' ||
    compact === 'auth' ||
    compact === 'session' ||
    compact === 'sessionid' ||
    compact === 'cookie' ||
    compact === 'setcookie'
  ) {
    return true;
  }
  if (
    /secret|password|passwd|passcode|passphrase|credential|apikey|authkey|clientkey|consumerkey|accesskey|privatekey|signingkey|encryptionkey|masterkey|licensekey|servicekey|subscriptionkey|sessionkey|sharedkey|accountkey|storagekey/.test(
      compact,
    )
  ) {
    return true;
  }
  if (/token|signature/.test(compact)) return true;
  if (compact === 'pwd' || compact.endsWith('pwd')) return true;
  return false;
}

function kvRowName(entry: unknown): string {
  if (!isRecord(entry)) return '';
  return str(entry.name ?? entry.key).trim();
}

function stripRows(value: unknown, isSensitive: (name: string) => boolean): unknown {
  if (!Array.isArray(value)) return value;
  return value.filter((entry) => !isSensitive(kvRowName(entry)));
}

/** Drop credential-looking Authorization/Bearer values and common token shapes from plain strings. */
function redactInlineSecrets(text: string): string {
  let out = text.replace(/\b(Bearer|Basic)\s+([A-Za-z0-9._~+/=-]{12,})/g, (match, scheme: string, token: string) => {
    if (/[{}]|\$/.test(token)) return match;
    // Skip plain lowercase phrases like "Bearer authentication"; real tokens have digits, symbols, or mixed case.
    const looksLikeToken = /[0-9._~+/=-]/.test(token) || (/[a-z]/.test(token) && /[A-Z]/.test(token));
    return looksLikeToken ? `${scheme} [redacted]` : match;
  });
  out = out
    .replace(/-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g, '[redacted private key]')
    .replace(/\bsk-(?:live-|test-|proj-)?[A-Za-z0-9_-]{16,}\b/g, '[redacted]')
    .replace(/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g, '[redacted]')
    .replace(/\bwhsec_[A-Za-z0-9]{16,}\b/g, '[redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[redacted]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[redacted]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[redacted]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[redacted]')
    .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[redacted]')
    .replace(/\bya29\.[A-Za-z0-9_-]{20,}\b/g, '[redacted]')
    .replace(/\bglpat-[A-Za-z0-9_-]{16,}\b/g, '[redacted]')
    .replace(/\bnpm_[A-Za-z0-9]{20,}\b/g, '[redacted]')
    .replace(/\bSG\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[redacted]');
  return out;
}

/** Remove Slack and Discord webhook URLs wherever they are typed. */
function redactChatWebhookUrls(text: string): string {
  return text
    .replace(/\bhttps?:\/\/hooks\.slack\.com\/(?:services|workflows|triggers)\/[A-Za-z0-9/_-]+/gi, 'https://hooks.slack.com/services/[redacted]')
    .replace(/\bhttps?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+/gi, 'https://discord.com/api/webhooks/[redacted]');
}

/** Remove userinfo and redact sensitive query values in one http(s) URL without reformatting it. */
function redactSingleUrlSecrets(text: string): string {
  let out = text.replace(/^(https?:\/\/)([^/?#@]+)@/i, '$1');
  const queryStart = out.indexOf('?');
  if (queryStart < 0) return out;
  const hashStart = out.indexOf('#', queryStart);
  const query = out.slice(queryStart + 1, hashStart >= 0 ? hashStart : undefined);
  const tail = hashStart >= 0 ? out.slice(hashStart) : '';
  if (!query) return out;
  const parts = query.split('&').map((part) => {
    if (!part) return part;
    const eq = part.indexOf('=');
    const rawKey = eq >= 0 ? part.slice(0, eq) : part;
    const rawValue = eq >= 0 ? part.slice(eq + 1) : '';
    let decodedKey = rawKey;
    let decodedValue = rawValue;
    try {
      decodedKey = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      decodedValue = decodeURIComponent(rawValue.replace(/\+/g, ' '));
    } catch {
      // Keep the raw key when it is not valid percent-encoding.
    }
    // Keep expressions such as {{ $json.token }} so exported workflows still work.
    if (/\{\{[\s\S]*?\}\}/.test(rawValue) || /\{\{[\s\S]*?\}\}/.test(decodedValue)) return part;
    return isSensitiveQueryName(decodedKey) ? `${rawKey}=[redacted]` : part;
  });
  out = `${out.slice(0, queryStart + 1)}${parts.join('&')}${tail}`;
  return out;
}

const URL_IN_TEXT = /https?:\/\/(?:\{\{[^}]*\}\}|[^\s"'<>])+/gi;

/** Remove userinfo and redact sensitive query values in URLs, including URLs inside free text. */
function redactUrlSecrets(text: string): string {
  const withChats = redactChatWebhookUrls(text);
  if (!withChats.includes('://')) return withChats;
  return withChats.replace(URL_IN_TEXT, (match) => redactSingleUrlSecrets(match));
}

const SECRET_ASSIGNMENT_KEY =
  'api[_-]?key|apikey|auth[_-]?key|authkey|auth[_-]?token|access[_-]?token|refresh[_-]?token|client[_-]?secret|clientkey|consumerkey|private[_-]?key|secret(?:[_-]?key)?|password|passwd|passcode|passphrase|pwd|session[_-]?token|token|x-api-key';
const SECRET_ASSIGNMENT_RE = new RegExp(
  `\\b(${SECRET_ASSIGNMENT_KEY})(\\s*[:=]\\s*)(?:"([^"\\n]{4,})"|'([^'\\n]{4,})'|([^\\s"'&,;<>()\\[\\]{}.:$]{4,})(?=$|[\\s"'&,<>]))`,
  'gi',
);
const TYPE_WORDS = /^(?:string|number|boolean|unknown|any|null|undefined|true|false|object|void|never)$/i;

/** Redact literal `key=value` or `key: value` secrets left in non-code text. */
function redactKeyValueSecrets(text: string): string {
  if (!text) return text;
  return text.replace(SECRET_ASSIGNMENT_RE, (match, key: string, sep: string, dq?: string, sq?: string, bare?: string) => {
    const value = dq ?? sq ?? bare ?? '';
    if (!value || value === '[redacted]' || /\{\{[\s\S]*?\}\}/.test(value)) return match;
    if (dq !== undefined || sq !== undefined) {
      const quote = dq !== undefined ? '"' : "'";
      return `${key}${sep}${quote}[redacted]${quote}`;
    }
    if (TYPE_WORDS.test(value) || /[.$]/.test(value)) return match;
    return `${key}${sep}[redacted]`;
  });
}

function sanitizeString(value: string, allowAssignments = true): string {
  const out = redactInlineSecrets(redactUrlSecrets(value));
  return allowAssignments ? redactKeyValueSecrets(out) : out;
}

function sanitizeHeaderEntry(entry: unknown): unknown {
  if (Array.isArray(entry)) {
    return entry.filter((row) => !isSensitiveHeaderName(kvRowName(row)));
  }
  if (isRecord(entry)) {
    const out: Dict = {};
    for (const [key, value] of Object.entries(entry)) {
      if (isSecretKeyName(key) || isSensitiveHeaderName(key)) continue;
      safeSet(out, key, value);
    }
    return out;
  }
  return entry;
}

function sanitizeQueryJson(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    // Not JSON: fall back to inline secret redaction.
    return sanitizeString(text);
  }
  if (!Array.isArray(parsed) && !isRecord(parsed)) return sanitizeString(text);
  const sanitized = sanitizeValue(sanitizeQueryEntry(parsed), 0);
  const before = JSON.stringify(parsed);
  const after = JSON.stringify(sanitized);
  return after === before ? text : after;
}

function sanitizeQueryEntry(entry: unknown): unknown {
  if (typeof entry === 'string') return sanitizeQueryJson(entry);
  if (Array.isArray(entry)) {
    return entry.filter((row) => !isSensitiveQueryName(kvRowName(row)));
  }
  if (isRecord(entry)) {
    const out: Dict = {};
    for (const [key, value] of Object.entries(entry)) {
      if (isSensitiveQueryName(key)) continue;
      safeSet(out, key, value);
    }
    return out;
  }
  return entry;
}

function sanitizeBodyString(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return text;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const sanitized = sanitizeValue(parsed, 0);
    const before = JSON.stringify(parsed);
    const after = JSON.stringify(sanitized);
    return after === before ? text : after;
  } catch {
    // Not JSON. Handle form-encoded text below and otherwise redact inline secrets.
  }
  if (/^[^=&\s]+=[^&]*(?:&[^=&\s]+=[^&]*)*$/.test(trimmed)) {
    const parts = trimmed.split('&').map((part) => {
      const eq = part.indexOf('=');
      const rawKey = eq >= 0 ? part.slice(0, eq) : part;
      let decodedKey = rawKey;
      try {
        decodedKey = decodeURIComponent(rawKey.replace(/\+/g, ' '));
      } catch {
        // Keep raw key.
      }
      if (isSecretKeyName(decodedKey) || isSensitiveQueryName(decodedKey)) return `${rawKey}=[redacted]`;
      return eq >= 0 ? `${rawKey}=${sanitizeString(part.slice(eq + 1))}` : part;
    });
    return parts.join('&');
  }
  return sanitizeString(text);
}

function sanitizeValue(value: unknown, depth: number, extraSecretKeys?: Set<string>): unknown {
  if (depth > 24) return '[truncated]';
  if (Array.isArray(value)) return value.map((entry) => sanitizeValue(entry, depth + 1, extraSecretKeys));
  if (typeof value === 'string') return sanitizeString(value);
  if (isRecord(value)) {
    const out: Dict = {};
    for (const [key, entry] of Object.entries(value)) {
      if (DANGEROUS_KEYS.has(key) || isSecretKeyName(key) || extraSecretKeys?.has(key)) continue;
      if (typeof entry === 'string' && /^(?:code|script)$/i.test(key)) {
        safeSet(out, key, sanitizeString(entry, false));
        continue;
      }
      let next = entry;
      if (/^headers$/i.test(key)) next = sanitizeHeaderEntry(entry);
      else if (/^query$/i.test(key)) next = sanitizeQueryEntry(entry);
      else if (/^(body|payload)$/i.test(key) && typeof entry === 'string') next = sanitizeBodyString(entry);
      safeSet(out, key, sanitizeValue(next, depth + 1, extraSecretKeys));
    }
    return out;
  }
  return value;
}

function sanitizeConfig(value: unknown, extraSecretKeys?: Set<string>): unknown {
  return sanitizeValue(value, 0, extraSecretKeys);
}

/** Round-trip config keeps behavior but drops secrets and workspace-local connection ids. */
function roundTripConfig(value: unknown, extraSecretKeys?: Set<string>): unknown {
  return sanitizeValue(value, 0, extraSecretKeys);
}

/** Scrub a JSON template string used by a custom API node (headers, query, or body). */
function sanitizeTemplateJson(text: string | undefined, kind: 'headers' | 'query' | 'body'): string {
  if (!text || !text.trim()) return text ?? '';
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return sanitizeString(text);
  }
  let next: unknown = parsed;
  if (kind === 'headers') next = sanitizeHeaderEntry(parsed);
  else if (kind === 'query') next = sanitizeQueryEntry(parsed);
  next = sanitizeValue(next, 0);
  return JSON.stringify(next);
}

/** Scrub an embedded custom node definition before it travels in an export. */
function sanitizeCustomDef(def: CustomNodeDef): CustomNodeDef {
  const fields = (Array.isArray(def.fields) ? def.fields : [])
    .filter((field) => !isSecretKeyName(field.key) && !DANGEROUS_KEYS.has(field.key))
    .map((field) => {
      const clean: CustomNodeFieldDef = { ...field };
      if (typeof clean.defaultValue === 'string') clean.defaultValue = sanitizeString(clean.defaultValue);
      if (typeof clean.placeholder === 'string') clean.placeholder = sanitizeString(clean.placeholder);
      if (typeof clean.help === 'string') clean.help = sanitizeString(clean.help);
      if (Array.isArray(clean.options)) clean.options = clean.options.map((option) => sanitizeString(String(option)));
      return clean;
    });
  return {
    id: def.id,
    name: sanitizeString(def.name),
    description: sanitizeString(def.description ?? ''),
    method: def.method,
    url: sanitizeString(def.url),
    headers: sanitizeTemplateJson(def.headers, 'headers'),
    query: sanitizeTemplateJson(def.query, 'query'),
    body: sanitizeTemplateJson(def.body, 'body'),
    contentType: def.contentType,
    auth: def.auth,
    authHeader: def.authHeader,
    resultKey: def.resultKey,
    fields,
    ...(def.createdAt ? { createdAt: def.createdAt } : {}),
    ...(def.updatedAt ? { updatedAt: def.updatedAt } : {}),
  };
}

/** Deep copy untrusted JSON while dropping prototype-changing keys. */
function stripDangerousKeys<T>(value: T, depth = 0): T {
  if (depth > MAX_IMPORT_DEPTH) return value;
  if (Array.isArray(value)) return value.map((entry) => stripDangerousKeys(entry, depth + 1)) as unknown as T;
  if (isRecord(value)) {
    const out: Dict = {};
    for (const [key, entry] of Object.entries(value)) {
      if (DANGEROUS_KEYS.has(key)) continue;
      safeSet(out, key, stripDangerousKeys(entry, depth + 1));
    }
    return out as T;
  }
  return value;
}

/** Reject oversized nesting before any clone or normalize step can overflow the stack. */
function assertImportShape(value: unknown): void {
  const stack: Array<{ node: unknown; depth: number }> = [{ node: value, depth: 0 }];
  while (stack.length) {
    const current = stack.pop()!;
    if (current.depth > MAX_IMPORT_DEPTH) {
      throw new Error(`That workflow file is too deeply nested (maximum depth is ${MAX_IMPORT_DEPTH}).`);
    }
    if (Array.isArray(current.node)) {
      for (const entry of current.node) {
        if (typeof entry === 'object' && entry !== null) stack.push({ node: entry, depth: current.depth + 1 });
      }
    } else if (isRecord(current.node)) {
      for (const entry of Object.values(current.node)) {
        if (typeof entry === 'object' && entry !== null) stack.push({ node: entry, depth: current.depth + 1 });
      }
    }
  }
}

function checkCounts(label: 'nodes' | 'edges', count: number): void {
  const max = label === 'nodes' ? MAX_IMPORT_NODES : MAX_IMPORT_EDGES;
  if (count > max) {
    throw new Error(`That workflow has too many ${label} (maximum ${max}).`);
  }
}

/** Prefix Terressamation expressions with `=` the way n8n expects them. */
function toN8nExpr(value: unknown): unknown {
  if (typeof value === 'string' && value.includes('{{') && !value.startsWith('=')) return `=${value}`;
  return value;
}

function stripEq(value: string): string {
  if (!value.startsWith('=')) return value;
  const rest = value.slice(1);
  // n8n sometimes exports `= {{ $json.x }}` with a stray space; trim it.
  return rest.trimStart().startsWith('{{') ? rest.trimStart() : rest;
}

function fromN8nValue(value: unknown): unknown {
  if (typeof value === 'string') return stripEq(value);
  return value;
}

function n8nValueToString(value: unknown): string {
  const clean = fromN8nValue(value);
  if (typeof clean === 'string') return clean;
  if (clean === undefined || clean === null) return '';
  if (typeof clean === 'object') {
    try {
      return JSON.stringify(clean);
    } catch {
      return String(clean);
    }
  }
  return String(clean);
}

/** Turn a field name or expression into a Terressamation expression. */
function n8nFieldToExpression(value: unknown): string {
  const clean = stripEq(n8nValueToString(value)).trim();
  if (!clean) return '';
  if (clean.includes('{{')) return clean;
  if (clean.startsWith('$json')) return `{{ ${clean} }}`;
  if (/^[A-Za-z_$][\w$]*(\.[\w$]+)*$/.test(clean)) return `{{ $json.${clean} }}`;
  return clean;
}

function n8nFieldExpr(value: unknown): unknown {
  const clean = stripEq(str(value)).trim();
  if (!clean) return '';
  if (clean.includes('{{')) return `=${clean}`;
  if (clean.startsWith('$json')) return `={{ ${clean} }}`;
  if (/^[A-Za-z_$][\w$]*(\.[\w$]+)*$/.test(clean)) return `={{ $json.${clean} }}`;
  return `=${clean}`;
}

interface KeyValue {
  name: string;
  value: string;
}

function kvList(value: unknown): KeyValue[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const row = rec(entry);
    const name = str(row.name).trim();
    if (!name) return [];
    return [{ name, value: str(row.value) }];
  });
}

function kvFromN8n(raw: unknown): KeyValue[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((entry) => {
      const row = rec(entry);
      const name = str(row.name).trim();
      if (!name) return [];
      return [{ name, value: n8nValueToString(row.value) }];
    });
  }
  const data = rec(raw);
  const nested = Array.isArray(data.parameters)
    ? data.parameters
    : Array.isArray(data.values)
      ? data.values
      : null;
  if (nested) return kvFromN8n(nested);
  return Object.entries(data).flatMap(([name, value]) => {
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') return [];
    return [{ name, value: String(value) }];
  });
}

function kvToN8nParameters(list: KeyValue[]): { parameters: Array<{ name: string; value: unknown }> } {
  return {
    parameters: list.map((row) => ({ name: row.name, value: toN8nExpr(row.value) })),
  };
}

/* ------------------------------ Conditions -------------------------------- */

const N8N_OPERATOR: Record<ConditionOperator, { type: string; operation: string }> = {
  equals: { type: 'string', operation: 'equals' },
  notEquals: { type: 'string', operation: 'notEquals' },
  contains: { type: 'string', operation: 'contains' },
  notContains: { type: 'string', operation: 'notContains' },
  gt: { type: 'number', operation: 'gt' },
  gte: { type: 'number', operation: 'gte' },
  lt: { type: 'number', operation: 'lt' },
  lte: { type: 'number', operation: 'lte' },
  exists: { type: 'string', operation: 'exists' },
  notExists: { type: 'string', operation: 'notExists' },
  regex: { type: 'string', operation: 'regex' },
  isEmpty: { type: 'string', operation: 'empty' },
  isNotEmpty: { type: 'string', operation: 'notEmpty' },
};

const REVERSE_OPERATOR: Record<string, ConditionOperator> = {
  equals: 'equals',
  equal: 'equals',
  notequals: 'notEquals',
  notequal: 'notEquals',
  contains: 'contains',
  notcontains: 'notContains',
  gt: 'gt',
  larger: 'gt',
  gte: 'gte',
  largerequal: 'gte',
  lt: 'lt',
  smaller: 'lt',
  lte: 'lte',
  smallerequal: 'lte',
  exists: 'exists',
  notexists: 'notExists',
  regex: 'regex',
  empty: 'isEmpty',
  isempty: 'isEmpty',
  notempty: 'isNotEmpty',
  isnotempty: 'isNotEmpty',
};

const NEEDS_RIGHT: ConditionOperator[] = [
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'gt',
  'gte',
  'lt',
  'lte',
  'regex',
];

export function conditionToN8n(condition: Condition): Dict {
  const operator = N8N_OPERATOR[condition.operator] ?? N8N_OPERATOR.equals;
  const needsRight = NEEDS_RIGHT.includes(condition.operator);
  return {
    id: n8nUuid(),
    leftValue: toN8nExpr(String(condition.left ?? '')),
    rightValue: needsRight ? toN8nExpr(String(condition.right ?? '')) : '',
    operator: { type: operator.type, operation: operator.operation },
  };
}

function conditionsToN8n(config: Dict): Dict {
  const conditions = Array.isArray(config.conditions) ? (config.conditions as Condition[]) : [];
  return {
    options: { caseSensitive: true, leftValue: '', typeValidation: 'loose', version: 2 },
    conditions: conditions.map((condition) => conditionToN8n(condition)),
    combinator: String(config.combinator ?? 'AND').toLowerCase() === 'or' ? 'or' : 'and',
  };
}

function reverseOperator(raw: unknown, fallback: ConditionOperator = 'equals'): ConditionOperator {
  if (typeof raw === 'string') {
    const key = raw.toLowerCase().replace(/[^a-z]/g, '');
    return REVERSE_OPERATOR[key] ?? fallback;
  }
  const operator = rec(raw);
  const operation = str(operator.operation).toLowerCase();
  return REVERSE_OPERATOR[operation.replace(/[^a-z]/g, '')] ?? fallback;
}

function legacyCondition(item: Dict, fallbackType = 'string'): Condition | null {
  const left = n8nValueToString(item.leftValue ?? item.value1 ?? item.left ?? item.value);
  if (!left && item.value1 === undefined && item.leftValue === undefined) return null;
  const rawOp = item.operator ?? item.operation ?? 'equals';
  let opKey: string;
  if (typeof rawOp === 'string') opKey = rawOp.toLowerCase().replace(/[^a-z]/g, '');
  else opKey = str(rec(rawOp).operation).toLowerCase().replace(/[^a-z]/g, '');
  if (opKey === 'equal' || opKey === 'equals') {
    if (fallbackType === 'number') return { left: stripEq(left), operator: 'equals', right: n8nValueToString(item.rightValue ?? item.value2) };
  }
  return {
    left: stripEq(left),
    operator: reverseOperator(rawOp),
    right: n8nValueToString(item.rightValue ?? item.value2 ?? item.right ?? item.value),
  };
}

export function conditionsFromN8n(raw: unknown): { conditions: Condition[]; combinator?: 'AND' | 'OR' } | null {
  if (!raw) return null;
  const data = rec(raw);
  const combinatorRaw = str(data.combinator ?? rec(data.options).combinator).toLowerCase();
  const combinator = combinatorRaw === 'or' ? 'OR' : combinatorRaw === 'and' ? 'AND' : undefined;

  const collect = (list: unknown[], fallbackType = 'string'): Condition[] =>
    list.flatMap((entry) => {
      const condition = legacyCondition(rec(entry), fallbackType);
      return condition ? [condition] : [];
    });

  if (Array.isArray(raw)) {
    return { conditions: collect(raw), ...(combinator ? { combinator } : {}) };
  }

  if (Array.isArray(data.conditions)) {
    return { conditions: collect(data.conditions), ...(combinator ? { combinator } : {}) };
  }

  // n8n IF v1 shape: conditions: { string: [...], number: [...], boolean: [...] }
  // Iterate object keys so conditions stay in the order they appear in the file.
  const legacyLists = Object.entries(data).flatMap(([kind, list]) => {
    if (!['string', 'number', 'boolean'].includes(kind) || !Array.isArray(list)) return [];
    return list.flatMap((entry) => {
      const condition = legacyCondition(rec(entry), kind);
      return condition ? [condition] : [];
    });
  });
  if (legacyLists.length > 0) {
    return { conditions: legacyLists, ...(combinator ? { combinator } : {}) };
  }
  return null;
}

/* ------------------------------ n8n export -------------------------------- */

interface ExportSpec {
  type: string;
  typeVersion: number;
  parameters: Dict;
  hint?: string;
}

function scheduleAtTime(config: Dict): { hour: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})$/.exec(str(config.atTime, '09:00').trim());
  return {
    hour: Math.min(23, Math.max(0, Number(match?.[1] ?? 9))),
    minute: Math.min(59, Math.max(0, Number(match?.[2] ?? 0))),
  };
}

const STICKY_COLOR_TO_N8N: Record<string, number> = { yellow: 1, pink: 2, blue: 3, green: 4 };
const N8N_STICKY_COLORS: Record<number, string> = { 1: 'yellow', 2: 'pink', 3: 'blue', 4: 'green' };

function aiPromptFor(node: WorkflowNode): { text: string; hint?: string } {
  const c = node.config ?? {};
  switch (node.type) {
    case 'ai.agent': {
      const system = str(c.systemPrompt).trim();
      const prompt = str(c.prompt).trim();
      return { text: [system, prompt].filter(Boolean).join('\n\n'), hint: 'Model and credentials are set on the Chat Model sub-node in n8n.' };
    }
    case 'ai.summarize':
      return {
        text: `Summarize the following text in at most ${Math.max(1, num(c.maxWords, 80))} words and save the result in "${str(c.outputField, 'summary')}":\n${str(c.text)}`,
        hint: 'Terressamation AI Summarizer. Recreate the output field mapping in n8n.',
      };
    case 'ai.classify':
      return {
        text: `Classify the following text into one of these categories: ${str(c.categories, 'general')}. Save the best label in "${str(c.outputField, 'category')}":\n${str(c.text)}`,
        hint: 'Terressamation AI Classifier. Recreate the label/confidence output in n8n.',
      };
    case 'ai.extract':
      return {
        text: `Extract these fields as a JSON object: ${str(c.schema, 'name, email')}. Save the object in "${str(c.outputField, 'data')}":\n${str(c.text)}`,
        hint: 'Terressamation AI Extract. Recreate the structured JSON output in n8n.',
      };
    case 'ai.sentiment':
      return {
        text: `Read the sentiment of the following text as positive, neutral, or negative. Save it in "${str(c.outputField, 'sentiment')}":\n${str(c.text)}`,
        hint: 'Terressamation AI Sentiment. Recreate the sentiment score output in n8n.',
      };
    case 'ai.translate':
      return {
        text: `Translate the following text into ${str(c.targetLanguage, 'Spanish')}. Save the translation in "${str(c.outputField, 'translation')}":\n${str(c.text)}`,
        hint: 'Terressamation AI Translate. Recreate the output field mapping in n8n.',
      };
    default:
      return { text: '' };
  }
}

function formPairsFromBody(body: string): KeyValue[] {
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed)) {
      return Object.entries(parsed).flatMap(([name, value]) => {
        if (value === undefined || value === null) return [];
        if (typeof value === 'object') return [{ name, value: JSON.stringify(value) }];
        return [{ name, value: String(value) }];
      });
    }
  } catch {
    // Not JSON; fall through to line parsing.
  }
  return body
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const eq = line.indexOf('=');
      if (eq <= 0) return [];
      return [{ name: line.slice(0, eq).trim(), value: line.slice(eq + 1).trim() }];
    });
}

function httpParams(c: Dict): Dict {
  const method = str(c.method, 'GET').toUpperCase();
  const params: Dict = {
    method: method.toLowerCase(),
    url: toN8nExpr(redactUrlSecrets(str(c.url))),
    options: {},
  };
  const headers = stripRows(kvList(c.headers), isSensitiveHeaderName) as ReturnType<typeof kvList>;
  if (headers.length > 0) {
    params.sendHeaders = true;
    params.headerParameters = kvToN8nParameters(
      headers.map((row) => ({ name: row.name, value: sanitizeString(row.value) })),
    );
  }
  const query = stripRows(kvList(c.query), isSensitiveQueryName) as ReturnType<typeof kvList>;
  if (query.length > 0) {
    params.sendQuery = true;
    params.queryParameters = kvToN8nParameters(
      query.map((row) => ({ name: row.name, value: sanitizeString(row.value) })),
    );
  }
  const body = str(c.body);
  const hasBodyMethod = !['GET', 'HEAD'].includes(method);
  if (hasBodyMethod && body.trim()) {
    const bodyType = str(c.bodyType, 'json');
    params.sendBody = true;
    if (bodyType === 'form') {
      params.contentType = 'form-urlencoded';
      params.specifyBody = 'keypair';
      const pairs = formPairsFromBody(body).filter(
        (row) => !isSecretKeyName(row.name) && !isSensitiveQueryName(row.name),
      );
      for (const row of pairs) row.value = sanitizeString(row.value);
      params.bodyParameters = kvToN8nParameters(pairs);
    } else if (bodyType === 'text') {
      params.contentType = 'raw';
      params.rawContentType = 'text/plain';
      params.body = toN8nExpr(sanitizeString(body));
    } else {
      params.contentType = 'json';
      params.specifyBody = 'json';
      let cleanBody = redactUrlSecrets(body);
      try {
        cleanBody = JSON.stringify(sanitizeValue(JSON.parse(body), 0));
      } catch {
        cleanBody = sanitizeString(body);
      }
      params.jsonBody = toN8nExpr(cleanBody);
    }
  }
  const timeoutSeconds = num(c.timeout, 0);
  if (timeoutSeconds > 0) {
    params.options = { timeout: Math.round(timeoutSeconds * 1000) };
  }
  return params;
}

function aggregateParams(c: Dict): { parameters: Dict; hint?: string } {
  const mode = str(c.mode, 'collect');
  const outputField = str(c.outputField, 'items');
  if (mode === 'collect' || !['count', 'sum', 'join', 'first'].includes(mode)) {
    return {
      parameters: {
        aggregate: 'aggregateAllItemData',
        destinationField: outputField,
        options: {},
      },
    };
  }
  return {
    parameters: {
      aggregate: 'aggregateIndividualFields',
      fieldsToAggregate: {
        fieldToAggregate: [
          {
            fieldToAggregate: toN8nExpr(str(c.valueExpression, '{{ $json.value }}')),
            renameField: true,
            outputFieldName: outputField,
          },
        ],
      },
      options: {},
    },
    hint: `Terressamation Aggregator used "${mode}". n8n has no direct equivalent; recreate it with a Code or Summarize node.`,
  };
}

function exportNodeSpec(node: WorkflowNode): ExportSpec {
  const c = node.config ?? {};
  const credHint = str(c.credentialId) ? 'Uses a Terressamation connection. Reconnect credentials in n8n.' : undefined;

  switch (node.type) {
    case 'trigger.manual':
      return { type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, parameters: {} };

    case 'trigger.webhook': {
      const method = str(c.method, 'POST').toUpperCase();
      const wantAny = method === 'ANY';
      return {
        type: 'n8n-nodes-base.webhook',
        typeVersion: 2,
        parameters: {
          path: str(c.path, 'webhook').replace(/^\/+/, '') || 'webhook',
          httpMethod: wantAny ? 'POST' : method,
          responseMode: 'onReceived',
          options: {},
        },
        hint: wantAny ? 'Terressamation accepted any HTTP method; n8n webhook was set to POST.' : undefined,
      };
    }

    case 'trigger.schedule': {
      const frequency = str(c.frequency, 'minutes');
      const interval = Math.max(1, Math.round(num(c.interval, 15)));
      if (frequency === 'cron') {
        const expression = str(c.cronExpression).trim();
        if (expression) {
          return {
            type: 'n8n-nodes-base.scheduleTrigger',
            typeVersion: 1.2,
            parameters: { rule: { interval: [{ field: 'cron', expression }] } },
            hint: 'Cron schedules use n8n Custom (Cron) mode. Check the expression in n8n after import.',
          };
        }
      }
      if (frequency === 'daily') {
        const { hour, minute } = scheduleAtTime(c);
        return {
          type: 'n8n-nodes-base.scheduleTrigger',
          typeVersion: 1.2,
          parameters: {
            rule: { interval: [{ field: 'days', daysInterval: 1, triggerAtHour: hour, triggerAtMinute: minute }] },
          },
        };
      }
      if (frequency === 'hours') {
        return {
          type: 'n8n-nodes-base.scheduleTrigger',
          typeVersion: 1.2,
          parameters: { rule: { interval: [{ field: 'hours', hoursInterval: interval }] } },
        };
      }
      return {
        type: 'n8n-nodes-base.scheduleTrigger',
        typeVersion: 1.2,
        parameters: { rule: { interval: [{ field: 'minutes', minutesInterval: interval }] } },
      };
    }

    case 'ai.agent':
    case 'ai.summarize':
    case 'ai.classify':
    case 'ai.extract':
    case 'ai.sentiment':
    case 'ai.translate': {
      const prompt = aiPromptFor(node);
      const hint = [prompt.hint, c.provider === 'demo' ? 'Demo AI is built into Terressamation only. Connect a model in n8n.' : undefined]
        .filter(Boolean)
        .join(' ');
      return {
        type: '@n8n/n8n-nodes-langchain.chainLlm',
        typeVersion: 1.7,
        parameters: {
          promptType: 'define',
          text: toN8nExpr(prompt.text),
        },
        hint: hint || undefined,
      };
    }

    case 'logic.if':
      return {
        type: 'n8n-nodes-base.if',
        typeVersion: 2.2,
        parameters: { conditions: conditionsToN8n(c) },
      };

    case 'logic.filter':
      return {
        type: 'n8n-nodes-base.filter',
        typeVersion: 2.2,
        parameters: { conditions: conditionsToN8n(c) },
        hint: 'Terressamation Filter has a discarded output; n8n Filter keeps matching items only.',
      };

    case 'logic.switch': {
      const value = toN8nExpr(str(c.value, '{{ $json.category }}'));
      const cases = ['case1', 'case2', 'case3'].map((key) => str(c[key]));
      return {
        type: 'n8n-nodes-base.switch',
        typeVersion: 3.2,
        parameters: {
          mode: 'rules',
          rules: {
            values: cases.map((caseValue) => ({
              conditions: {
                options: { caseSensitive: true, typeValidation: 'loose', version: 2 },
                conditions: [
                  {
                    id: n8nUuid(),
                    leftValue: value,
                    rightValue: toN8nExpr(caseValue),
                    operator: { type: 'string', operation: 'equals' },
                  },
                ],
                combinator: 'and',
              },
              renameOutput: true,
              outputKey: caseValue || 'case',
            })),
          },
          options: { fallbackOutput: 'extra', renameFallbackOutput: 'fallback' },
        },
      };
    }

    case 'ai.route':
      return {
        type: 'n8n-nodes-base.switch',
        typeVersion: 3.2,
        parameters: {
          mode: 'rules',
          rules: { values: [] },
          options: {},
        },
        hint: 'Terressamation AI Router exported as a placeholder n8n Switch node. Add the category rules and connections in n8n, or export from Terressamation again.',
      };

    case 'logic.noop':
      return {
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        parameters: {},
        hint: 'Terressamation Do Nothing exported as the n8n No Operation node.',
      };

    case 'logic.chance':
      return {
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        parameters: {},
        hint: 'Terressamation Random Chance has no direct n8n export yet. Recreate the random split with an n8n Code or IF node, or keep the file in Terressamation.',
      };

    case 'logic.errorCheck': {
      const field = str(c.field, 'error').trim() || 'error';
      return {
        type: 'n8n-nodes-base.if',
        typeVersion: 2.2,
        parameters: {
          conditions: conditionsToN8n({
            combinator: 'AND',
            conditions: [{ left: `{{ $json.${field} }}`, operator: 'exists' }],
          }),
        },
        hint: 'Terressamation Check for Errors exported as an n8n IF node that checks whether the error field exists. Check the condition in n8n.',
      };
    }

    case 'logic.compare': {
      const key1 = n8nFieldExpr(str(c.key1, '{{ $json.id }}'));
      const key2 = n8nFieldExpr(str(c.key2, '{{ $json.id }}'));
      return {
        type: 'n8n-nodes-base.compareDatasets',
        typeVersion: 2,
        parameters: { mode: 'keepEverything', options: {} },
        hint: `Terressamation Compare Lists exported as the n8n Compare Datasets node. Set the match fields to ${key1} and ${key2} in n8n and check which outputs you need.`,
      };
    }

    case 'logic.waitUntil':
      return {
        type: 'n8n-nodes-base.wait',
        typeVersion: 1.1,
        parameters: {
          resume: 'specificTime',
          dateTime: toN8nExpr(str(c.until, '{{ $json.sendAt }}')),
        },
        hint: 'Terressamation Wait Until Time exported as the n8n Wait node set to resume at a time. Check the date field and the longest wait in n8n.',
      };

    case 'logic.lookup':
    case 'logic.timeWindow':
    case 'logic.topPerGroup':
    case 'logic.firstValue':
    case 'logic.pick':
    case 'core.units':
    case 'core.dateDiff':
    case 'core.timeZone':
    case 'core.extractInfo':
    case 'core.priceCalc':
    case 'core.recipeScale':
    case 'core.cleanText':
    case 'core.textStats':
    case 'core.tally': {
      const label = getNodeType(node.type)?.label ?? node.type;
      return {
        type: 'n8n-nodes-base.code',
        typeVersion: 2,
        parameters: {
          mode: 'runOnceForAllItems',
          jsCode: `// Terressamation ${label} placeholder.\n// Recreate this step in n8n, or keep it in Terressamation.\nreturn $input.all();`,
        },
        hint: `Terressamation ${label} exported as a Code placeholder. Recreate it in n8n, or keep the node in Terressamation.`,
      };
    }

    case 'core.http':
      return {
        type: 'n8n-nodes-base.httpRequest',
        typeVersion: 4.2,
        parameters: httpParams(c),
        hint: credHint,
      };

    case 'core.graphql':
      return {
        type: 'n8n-nodes-base.graphql',
        typeVersion: 1.1,
        parameters: {
          endpoint: toN8nExpr(str(c.url)),
          requestMethod: 'POST',
          query: toN8nExpr(str(c.query)),
          variables: str(c.variables, '{}'),
          options: {},
        },
        hint: 'Terressamation GraphQL node exported as the n8n GraphQL node. Recheck headers, variables, and credentials in n8n.',
      };

    case 'core.markdown':
      return {
        type: 'n8n-nodes-base.markdown',
        typeVersion: 1,
        parameters: {
          mode: str(c.mode) === 'htmlToMarkdown' ? 'htmlToMarkdown' : 'markdownToHtml',
          value: toN8nExpr(str(c.text)),
          options: {},
        },
        hint: 'Terressamation Markdown node exported as the n8n Markdown node. Check the conversion direction and output field in n8n.',
      };

    case 'core.xml':
      return {
        type: 'n8n-nodes-base.xml',
        typeVersion: 1,
        parameters: {
          mode: str(c.operation) === 'build' ? 'jsonToXml' : 'xmlToJson',
          data: toN8nExpr(str(c.value)),
          rootName: str(c.rootName, 'root'),
          outputField: str(c.outputField, 'data'),
          options: {},
        },
        hint: 'Terressamation XML node exported as the n8n XML node. Check the parse/build mode and input field in n8n.',
      };

    case 'core.html':
      return {
        type: 'n8n-nodes-base.html',
        typeVersion: 1.1,
        parameters: {
          operation:
            str(c.operation) === 'links' ? 'extractLinks' : str(c.operation) === 'title' ? 'extractTitle' : 'extractText',
          data: toN8nExpr(str(c.value)),
          outputField: str(c.outputField, 'data'),
          options: {},
        },
        hint: 'Terressamation HTML node exported as the n8n HTML node. Check the extraction operation and input field in n8n.',
      };

    case 'core.stopError':
      return {
        type: 'n8n-nodes-base.stopAndError',
        typeVersion: 1,
        parameters: {
          errorType: 'errorMessage',
          errorMessage: toN8nExpr(str(c.message, 'Workflow stopped by Stop and Error node.')),
        },
      };

    case 'core.set': {
      const fields = kvList(c.fields);
      return {
        type: 'n8n-nodes-base.set',
        typeVersion: 3.4,
        parameters: {
          assignments: {
            assignments: fields.map((field) => ({
              id: n8nUuid(),
              name: field.name,
              value: toN8nExpr(field.value),
              type: 'string',
            })),
          },
          includeOtherFields: c.includeOtherFields !== false,
          options: {},
        },
      };
    }

    case 'core.code':
      return {
        type: 'n8n-nodes-base.code',
        typeVersion: 2,
        parameters: {
          mode: c.mode === 'each' ? 'runOnceForEachItem' : 'runOnceForAllItems',
          jsCode: str(c.code),
          options: {},
        },
      };

    case 'core.merge': {
      const combine = str(c.mode) === 'combineByPosition';
      return {
        type: 'n8n-nodes-base.merge',
        typeVersion: 3,
        parameters: {
          mode: combine ? 'combine' : 'append',
          ...(combine ? { combineBy: 'combineByPosition' } : {}),
          numberInputs: Math.max(2, getNodeType('core.merge')?.inputs.length ?? 2),
          options: {},
        },
      };
    }

    case 'core.wait':
      return {
        type: 'n8n-nodes-base.wait',
        typeVersion: 1.1,
        parameters: { amount: Math.max(0, num(c.seconds, 1)), unit: 'seconds' },
      };

    case 'core.note':
      return {
        type: 'n8n-nodes-base.stickyNote',
        typeVersion: 1,
        parameters: {
          content: str(c.text),
          height: 180,
          width: 280,
          color: STICKY_COLOR_TO_N8N[str(c.color, 'yellow')] ?? 1,
        },
      };

    case 'core.splitOut':
      return {
        type: 'n8n-nodes-base.splitOut',
        typeVersion: 1,
        parameters: {
          fieldToSplitOut: n8nFieldExpr(str(c.field, '{{ $json.items }}')),
          include: 'noOtherFields',
          options: {},
        },
      };

    case 'core.aggregate':
      return { type: 'n8n-nodes-base.aggregate', typeVersion: 1, ...aggregateParams(c) };

    case 'core.limit':
      return {
        type: 'n8n-nodes-base.limit',
        typeVersion: 1,
        parameters: {
          maxItems: Math.max(0, Math.round(num(c.max, 5))),
          keep: str(c.from) === 'last' ? 'lastItems' : 'firstItems',
        },
      };

    case 'core.sort': {
      const field = n8nFieldExpr(str(c.field, '{{ $json.score }}'));
      return {
        type: 'n8n-nodes-base.sort',
        typeVersion: 1,
        parameters: {
          sortFieldsUi: {
            sortField: [
              {
                fieldName: field,
                order: str(c.order) === 'asc' ? 'ascending' : 'descending',
              },
            ],
          },
          options: {},
        },
      };
    }

    case 'core.dedupe': {
      const field = str(c.field, '{{ $json.email }}');
      return {
        type: 'n8n-nodes-base.removeDuplicates',
        typeVersion: 2,
        parameters: {
          operation: 'removeDuplicateInputItems',
          compareItems: 'selectedFields',
          fieldsToCompare: n8nFieldExpr(field),
          options: {},
        },
      };
    }

    case 'core.json': {
      const outputField = str(c.outputField, 'data');
      const mode = str(c.mode, 'parse') === 'stringify' ? 'stringify' : 'parse';
      const value = str(c.value, '{{ $json.payload }}');
      const jsCode =
        mode === 'parse'
          ? `// Terressamation JSON node: parse JSON stored in "${outputField}".\n// Terressamation input: ${value.replace(/\n/g, ' ')}\nconst raw = $input.first().json;\nreturn [{ json: { ...raw, ${JSON.stringify(outputField)}: typeof raw.payload === 'string' ? JSON.parse(raw.payload) : raw.payload } }];`
          : `// Terressamation JSON node: stringify a value into "${outputField}".\n// Terressamation input: ${value.replace(/\n/g, ' ')}\nconst raw = $input.first().json;\nreturn [{ json: { ...raw, ${JSON.stringify(outputField)}: JSON.stringify(raw.payload ?? raw) } }];`;
      return {
        type: 'n8n-nodes-base.code',
        typeVersion: 2,
        parameters: { mode: 'runOnceForAllItems', jsCode, options: {} },
        hint: `Terressamation JSON node (${mode} → ${outputField}). Adjust the field mapping in the generated Code node.`,
      };
    }

    case 'core.mask':
      return {
        type: 'n8n-nodes-base.code',
        typeVersion: 2,
        parameters: {
          mode: 'runOnceForAllItems',
          jsCode:
            '// Terressamation Mask Data placeholder.\n// Recreate the masking logic in this Code node, or keep the Mask Data node in Terressamation.\nreturn $input.all();',
          options: {},
        },
        hint: 'Terressamation Mask Data exported as a Code placeholder. Recreate the masking in n8n, or keep this node in Terressamation.',
      };

    case 'core.jsonSchema':
      return {
        type: 'n8n-nodes-base.code',
        typeVersion: 2,
        parameters: {
          mode: 'runOnceForAllItems',
          jsCode:
            '// Terressamation JSON Schema Check placeholder.\n// Recreate the validation in this Code node, or keep the JSON Schema Check node in Terressamation.\nreturn $input.all();',
          options: {},
        },
        hint: 'Terressamation JSON Schema Check exported as a Code placeholder. Recreate the validation in n8n, or keep this node in Terressamation.',
      };

    case 'core.diff':
      return {
        type: 'n8n-nodes-base.code',
        typeVersion: 2,
        parameters: {
          mode: 'runOnceForAllItems',
          jsCode:
            '// Terressamation Text Diff placeholder.\n// Recreate the comparison in this Code node, or keep the Text Diff node in Terressamation.\nreturn $input.all();',
          options: {},
        },
        hint: 'Terressamation Text Diff exported as a Code placeholder. Recreate the comparison in n8n, or keep this node in Terressamation.',
      };

    case 'core.yaml':
      return {
        type: 'n8n-nodes-base.code',
        typeVersion: 2,
        parameters: {
          mode: 'runOnceForAllItems',
          jsCode:
            '// Terressamation YAML placeholder.\n// Recreate the conversion in this Code node, or keep the YAML node in Terressamation.\nreturn $input.all();',
          options: {},
        },
        hint: 'Terressamation YAML exported as a Code placeholder. Recreate the conversion in n8n, or keep this node in Terressamation.',
      };

    case 'core.jsonl':
      return {
        type: 'n8n-nodes-base.code',
        typeVersion: 2,
        parameters: {
          mode: 'runOnceForAllItems',
          jsCode:
            '// Terressamation JSON Lines placeholder.\n// Recreate the conversion in this Code node, or keep the JSON Lines node in Terressamation.\nreturn $input.all();',
          options: {},
        },
        hint: 'Terressamation JSON Lines exported as a Code placeholder. Recreate the conversion in n8n, or keep this node in Terressamation.',
      };

    case 'action.slack': {
      const message = toN8nExpr(str(c.message));
      return {
        type: 'n8n-nodes-base.slack',
        typeVersion: 2.2,
        parameters: {
          authentication: 'webhook',
          operation: 'post',
          select: 'channel',
          text: message,
          otherOptions: {},
        },
        hint: 'Slack incoming-webhook URL is a secret and was removed from this export. Reconnect Slack credentials or add your webhook URL in n8n.',
      };
    }

    case 'action.discord': {
      const username = str(c.username).trim();
      return {
        type: 'n8n-nodes-base.discord',
        typeVersion: 2,
        parameters: {
          authentication: 'webhook',
          content: toN8nExpr(str(c.content)),
          ...(username ? { username } : {}),
          options: {},
        },
        hint: 'Discord webhook URL is a secret and was removed from this export. Reconnect Discord credentials or add your webhook URL in n8n.',
      };
    }

    case 'trigger.form':
      return {
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        parameters: {},
        hint: 'Terressamation Form Trigger has no direct n8n equivalent in this export. Rebuild it with an n8n Form Trigger or keep the file in Terressamation.',
      };

    case 'trigger.chat':
      return {
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        parameters: {},
        hint: 'Terressamation Chat Trigger has no direct n8n equivalent in this export. Use the n8n Chat Trigger, or keep the file in Terressamation.',
      };

    case 'core.dateTime':
    case 'core.crypto':
    case 'core.csv':
    case 'core.subworkflow':
    case 'core.respond':
      return {
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        parameters: {},
        hint: `Terressamation ${getNodeType(node.type)?.label ?? node.type} has no direct n8n export yet. Recreate it with the matching n8n node, or keep the file in Terressamation.`,
      };

    default: {
      if (node.type.startsWith('custom.') && node.customDef) {
        const custom = node.customDef;
        return {
          type: 'n8n-nodes-base.httpRequest',
          typeVersion: 4.2,
          parameters: {
            method: custom.method,
            url: redactUrlSecrets(custom.url).replace(/\{(\w+)\}/g, (_, key: string) => `={{ $json.${key} }}`),
            options: {},
          },
          hint: `Terressamation custom API node "${custom.name}" exported as a generic HTTP Request. Recreate auth and body in n8n, or keep this node in Terressamation.`,
        };
      }
      const integration = node.type.startsWith('app.') ? getIntegrationDef(node.type) : undefined;
      if (integration) {
        const op = integration.operations.find((entry) => entry.id === String(c.operation ?? '')) ?? integration.operations[0];
        const url = `${integration.baseUrl}${op.path === '/' ? '' : op.path}`.replace(/\{(\w+)\}/g, (_, key: string) => `={{ $json.${key} }}`);
        const parameters: Record<string, unknown> = { method: op.method, url, options: {} };
        const secretKeys = secretFieldKeys(node);
        const queryEntries = Object.entries(op.query ?? {})
          .filter(([, field]) => {
            const raw = str(c[field]);
            const isSecretField = secretKeys?.has(field) || isSecretKeyName(field);
            // Never write a literal credential into n8n query parameters. Expressions are safe to keep.
            return !isSecretField || isExpressionValue(raw);
          })
          .map(([param, field]) => ({
            name: param,
            value: toN8nExpr(str(c[field])),
          }));
        if (queryEntries.length) {
          parameters.sendQuery = true;
          parameters.queryParameters = { parameters: queryEntries };
        }
        if (op.body !== undefined && op.method !== 'GET') {
          parameters.sendBody = true;
          if (op.contentType === 'form') {
            parameters.contentType = 'form-urlencoded';
            parameters.bodyParameters = { parameters: [] };
          } else {
            parameters.contentType = 'json';
            parameters.specifyBody = 'json';
            parameters.jsonBody = '={{ JSON.stringify($json) }}';
          }
        }
        return {
          type: 'n8n-nodes-base.httpRequest',
          typeVersion: 4.2,
          parameters,
          hint: `Terressamation ${integration.label} (${op.label}) exported as a generic HTTP Request. Recreate auth and the exact body in n8n, or keep this node in Terressamation.`,
        };
      }
      return {
        type: 'n8n-nodes-base.noOp',
        typeVersion: 1,
        parameters: {},
        hint: `Unknown Terressamation node type "${node.type}".`,
      };
    }
  }
}

/** Native n8n node fields for Terressamation reliability settings. */
function n8nNodeRuntimeSettings(
  settings: WorkflowNode['settings'],
): Pick<N8nNodeJson, 'onError' | 'retryOnFail' | 'maxTries' | 'waitBetweenTries'> {
  if (!settings) return {};
  const out: Pick<N8nNodeJson, 'onError' | 'retryOnFail' | 'maxTries' | 'waitBetweenTries'> = {};
  if (settings.onError === 'stop') out.onError = 'stopWorkflow';
  else if (settings.onError === 'continue') out.onError = 'continueRegularOutput';
  else if (settings.onError === 'errorOutput') out.onError = 'continueErrorOutput';
  if (settings.retryOnFail === true) {
    const tries = Math.trunc(num(settings.maxTries, 2));
    const wait = Math.trunc(num(settings.retryWaitMs, 500));
    out.retryOnFail = true;
    out.maxTries = Number.isFinite(tries) ? Math.min(10, Math.max(1, tries)) : 2;
    out.waitBetweenTries = Number.isFinite(wait) ? Math.min(60_000, Math.max(0, wait)) : 500;
  }
  return out;
}

/** Read reliability settings written by a native n8n workflow. */
function nodeSettingsFromN8n(entry: Dict): WorkflowNode['settings'] | undefined {
  const settings: NonNullable<WorkflowNode['settings']> = {};
  if (entry.onError === 'continueErrorOutput') settings.onError = 'errorOutput';
  else if (entry.onError === 'continueRegularOutput') settings.onError = 'continue';
  else if (entry.onError === 'stopWorkflow') settings.onError = 'stop';
  if (entry.retryOnFail === true) {
    const tries = Math.trunc(num(entry.maxTries, 2));
    const wait = Math.trunc(num(entry.waitBetweenTries, 500));
    settings.retryOnFail = true;
    settings.maxTries = Number.isFinite(tries) ? Math.min(10, Math.max(1, tries)) : 2;
    settings.retryWaitMs = Number.isFinite(wait) ? Math.min(60_000, Math.max(0, wait)) : 500;
  }
  return Object.keys(settings).length > 0 ? settings : undefined;
}

/** Convert a Terressamation workflow to n8n's workflow JSON shape. */
export function toN8nWorkflow(workflow: Workflow): N8nWorkflowJson {
  const usedNames = new Set<string>();
  const exportNameById = new Map<string, string>();
  const nodeById = new Map(workflow.nodes.map((node) => [node.id, node]));
  const roundTripNodes: NonNullable<N8nWorkflowJson['meta']['terressamation']>['nodes'] = {};
  const pinData: N8nWorkflowJson['pinData'] = {};
  const roundTripLocale = normalizeLocaleTag(workflow.settings?.locale);

  const nodes: N8nNodeJson[] = workflow.nodes.map((node, index) => {
    const baseName = (node.name || nodeTypeDef(node)?.label || `Node ${index + 1}`).trim() || `Node ${index + 1}`;
    let name = baseName;
    let suffix = 2;
    while (usedNames.has(name)) {
      name = `${baseName} ${suffix}`;
      suffix += 1;
    }
    usedNames.add(name);
    exportNameById.set(node.id, name);

    const spec = exportNodeSpec(node);
    const notes = [node.notes?.trim(), spec.hint?.trim()].filter(Boolean).join(' | ');
    const exportId = n8nUuid();
    const normalizedPinned = normalizePinnedData(node.pinnedData);
    const cleanPinned =
      normalizedPinned !== undefined
        ? (sanitizeValue(normalizedPinned, 0) as Array<{ json: Record<string, unknown> }>)
        : undefined;
    if (cleanPinned !== undefined) pinData[name] = cleanPinned;
    roundTripNodes[exportId] = {
      type: node.type,
      config: roundTripConfig(node.config ?? {}, secretFieldKeys(node)) as Record<string, unknown>,
      ...(node.notes?.trim() ? { notes: sanitizeString(node.notes.trim()) } : {}),
      ...(node.disabled ? { disabled: true } : {}),
      ...(node.settings && Object.keys(node.settings).length > 0
        ? { settings: sanitizeValue(node.settings, 0) as Record<string, unknown> }
        : {}),
      ...(cleanPinned !== undefined ? { pinnedData: cleanPinned } : {}),
      ...(node.customDef ? { customDef: sanitizeCustomDef(node.customDef) } : {}),
    };
    return {
      parameters: spec.parameters,
      id: exportId,
      name,
      type: spec.type,
      typeVersion: spec.typeVersion,
      position: [Math.round(num(node.position?.x, 0)), Math.round(num(node.position?.y, 0))],
      ...(notes ? { notes: sanitizeString(notes).slice(0, 600) } : {}),
      ...(node.disabled ? { disabled: true } : {}),
      ...n8nNodeRuntimeSettings(node.settings),
    };
  });

  const connections: Record<string, { main?: N8nConnection[][] }> = {};
  for (const edge of workflow.edges) {
    const source = nodeById.get(edge.source);
    const target = nodeById.get(edge.target);
    const sourceName = exportNameById.get(edge.source);
    const targetName = exportNameById.get(edge.target);
    if (!source || !target || !sourceName || !targetName) continue;

    if (source.type === 'core.note' || target.type === 'core.note') continue;
    const sourceDef = nodeTypeDef(source);
    const targetDef = nodeTypeDef(target);
    if (!sourceDef || !targetDef || sourceDef.outputs.length === 0 || targetDef.inputs.length === 0) continue;

    const sourceOutputs = getNodeOutputs(source, sourceDef);
    const requestedSource = edge.sourceHandle ?? sourceOutputs[0]?.id ?? sourceDef.outputs[0].id;
    const requestedTarget = edge.targetHandle ?? targetDef.inputs[0].id;
    const foundSource = sourceOutputs.findIndex((port) => port.id === requestedSource);
    const sourceIndex = foundSource >= 0 ? foundSource : 0;
    const foundTarget = targetDef.inputs.findIndex((port) => port.id === requestedTarget);
    const targetIndex = foundTarget >= 0 ? foundTarget : 0;

    const entry = connections[sourceName] ?? (connections[sourceName] = { main: [] });
    const main = entry.main ?? (entry.main = []);
    while (main.length <= sourceIndex) main.push([]);
    if (!main[sourceIndex].some((link) => link.node === targetName && link.index === targetIndex)) {
      main[sourceIndex].push({ node: targetName, type: 'main', index: targetIndex });
    }
  }

  return {
    name: workflow.name || 'Untitled workflow',
    nodes,
    connections,
    settings: { executionOrder: 'v1' },
    pinData,
    active: false,
    meta: {
      templateCredsSetupCompleted: true,
      terressamation: {
        version: 1,
        ...(roundTripLocale ? { settings: { locale: roundTripLocale } } : {}),
        nodes: roundTripNodes,
      },
    },
  };
}

/** Export a Terressamation workflow as pretty n8n-compatible JSON. */
export function exportN8nJson(workflow: Workflow): string {
  return JSON.stringify(toN8nWorkflow(workflow), null, 2);
}

/** Export a Terressamation workflow with its full graph and no credential values. */
export function exportTerressamationJson(workflow: Workflow): string {
  const exported = {
    format: 'terressamation',
    version: 1,
    exportedAt: new Date().toISOString(),
    workflow: {
      name: workflow.name || 'Untitled workflow',
      description: workflow.description ?? '',
      nodes: workflow.nodes.map((node) => {
        const pinned = normalizePinnedData(node.pinnedData);
        return {
          id: node.id,
          type: node.type,
          name: node.name,
          position: { x: num(node.position?.x, 0), y: num(node.position?.y, 0) },
          config: sanitizeConfig(node.config ?? {}, secretFieldKeys(node)),
          ...(node.notes ? { notes: sanitizeString(node.notes) } : {}),
          ...(node.disabled ? { disabled: true } : {}),
          ...(pinned !== undefined ? { pinnedData: sanitizeValue(pinned, 0) } : {}),
          ...(node.customDef ? { customDef: sanitizeCustomDef(node.customDef) } : {}),
        };
      }),
      edges: workflow.edges.map((edge) => ({
        id: edge.id,
        source: edge.source,
        ...(edge.sourceHandle !== undefined ? { sourceHandle: edge.sourceHandle } : {}),
        target: edge.target,
        ...(edge.targetHandle !== undefined ? { targetHandle: edge.targetHandle } : {}),
      })),
      tags: Array.isArray(workflow.tags) ? workflow.tags.filter((tag) => typeof tag === 'string') : [],
      settings: sanitizeConfig(workflow.settings ?? {}),
    },
  };
  return JSON.stringify(exported, null, 2);
}

/* ------------------------------ n8n import -------------------------------- */

const N8N_TYPE_MAP: Record<string, string> = {
  manualtrigger: 'trigger.manual',
  webhook: 'trigger.webhook',
  scheduletrigger: 'trigger.schedule',
  httprequest: 'core.http',
  code: 'core.code',
  set: 'core.set',
  merge: 'core.merge',
  wait: 'core.wait',
  if: 'logic.if',
  filter: 'logic.filter',
  switch: 'logic.switch',
  comparedatasets: 'logic.compare',
  splitout: 'core.splitOut',
  aggregate: 'core.aggregate',
  limit: 'core.limit',
  sort: 'core.sort',
  removeduplicates: 'core.dedupe',
  graphql: 'core.graphql',
  markdown: 'core.markdown',
  xml: 'core.xml',
  html: 'core.html',
  stopanderror: 'core.stopError',
  stickynote: 'core.note',
  slack: 'action.slack',
  discord: 'action.discord',
  chainllm: 'ai.agent',
  basicllmchain: 'ai.agent',
  openai: 'ai.agent',
  agent: 'ai.agent',
  conversationalagent: 'ai.agent',
  openaiagent: 'ai.agent',
  toolsagent: 'ai.agent',
  reactagent: 'ai.agent',
  lmchatopenai: 'ai.agent',
  lmchatollama: 'ai.agent',
  lmchatanthropic: 'ai.agent',
  lmchatgooglegemini: 'ai.agent',
  textclassifier: 'ai.classify',
  sentimentanalysis: 'ai.sentiment',
  informationextractor: 'ai.extract',
  summarizationchain: 'ai.summarize',
};

function mapN8nType(n8nType: string): string | null {
  const normalized = n8nType.trim().toLowerCase();
  if (!normalized) return null;
  const suffix = normalized.split('.').pop() ?? normalized;
  const direct = N8N_TYPE_MAP[suffix];
  if (direct) return direct;
  // Some exports use namespace prefixes with dashes or camelCase variants.
  if (suffix.includes('manualtrigger')) return 'trigger.manual';
  if (suffix.includes('scheduletrigger')) return 'trigger.schedule';
  if (suffix.includes('httprequest')) return 'core.http';
  if (suffix.includes('removeduplicates')) return 'core.dedupe';
  if (suffix.includes('splitout')) return 'core.splitOut';
  if (suffix.includes('chainllm') || suffix.includes('lmchat') || suffix.includes('basicllmchain')) return 'ai.agent';
  if (suffix.includes('textclassifier')) return 'ai.classify';
  if (suffix.includes('informationextractor')) return 'ai.extract';
  if (suffix.includes('sentimentanalysis')) return 'ai.sentiment';
  if (suffix.includes('summarization')) return 'ai.summarize';
  return null;
}

function promptTextFromN8n(value: unknown, depth = 0): string {
  if (depth > 4 || value === undefined || value === null) return '';
  if (typeof value === 'string') return stripEq(value);
  if (Array.isArray(value)) {
    return value
      .map((entry) => promptTextFromN8n(entry, depth + 1))
      .filter(Boolean)
      .join('\n');
  }
  const data = rec(value);
  for (const key of ['text', 'prompt', 'message', 'content', 'value', 'query']) {
    if (data[key] !== undefined) {
      const text = promptTextFromN8n(data[key], depth + 1);
      if (text) return text;
    }
  }
  for (const key of ['messages', 'messageValues', 'values', 'items']) {
    if (data[key] !== undefined) {
      const text = promptTextFromN8n(data[key], depth + 1);
      if (text) return text;
    }
  }
  return '';
}

function categoriesFromN8n(value: unknown): string {
  if (typeof value === 'string') return stripEq(value).trim();
  const data = rec(value);
  const list = Array.isArray(data.categories) ? data.categories : Array.isArray(value) ? value : [];
  return list
    .map((entry) => {
      if (typeof entry === 'string') return entry;
      const row = rec(entry);
      return str(row.category ?? row.name ?? row.value);
    })
    .map((entry) => entry.trim())
    .filter(Boolean)
    .join(', ');
}

function configFromN8n(type: string, paramsRaw: unknown): Dict {
  const p = rec(paramsRaw);
  const c: Dict = {};

  switch (type) {
    case 'trigger.webhook': {
      const path = stripEq(str(p.path)).replace(/^\/+/, '');
      if (path) c.path = path;
      const method = str(p.httpMethod ?? p.method ?? 'POST').toUpperCase();
      c.method = ['ANY', 'POST', 'GET', 'PUT', 'PATCH', 'DELETE'].includes(method) ? method : 'POST';
      break;
    }

    case 'trigger.schedule': {
      const rule = rec(p.rule);
      const interval = Array.isArray(rule.interval) ? rec(rule.interval[0]) : rec(rule.interval);
      const field = str(interval.field, 'minutes').toLowerCase();
      if (field === 'cron') {
        const expression = stripEq(str(interval.expression ?? interval.cronExpression ?? p.expression)).trim().slice(0, 120);
        if (expression) {
          c.frequency = 'cron';
          c.cronExpression = expression;
          break;
        }
      }
      if (field === 'days' || field === 'weeks' || field === 'months') {
        c.frequency = 'daily';
        c.interval = 15;
        c.atTime = `${String(Math.min(23, Math.max(0, Math.round(num(interval.triggerAtHour, 9))))).padStart(2, '0')}:${pad2(num(interval.triggerAtMinute, 0))}`;
      } else if (field === 'hours') {
        c.frequency = 'hours';
        c.interval = Math.max(1, num(interval.hoursInterval ?? interval.interval, 1));
      } else {
        c.frequency = 'minutes';
        c.interval = Math.max(1, num(interval.minutesInterval ?? interval.interval, 5));
      }
      break;
    }

    case 'core.http': {
      const method = str(p.method ?? p.requestMethod ?? 'GET').toUpperCase();
      let hasImportedBody = false;
      c.method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? method : 'GET';
      const url = stripEq(str(p.url)).trim();
      if (url) c.url = url;
      if (p.headerParameters !== undefined || p.headers !== undefined) {
        c.headers = kvFromN8n(p.headerParameters ?? p.headers);
      }
      if (p.queryParameters !== undefined || p.query !== undefined) {
        c.query = kvFromN8n(p.queryParameters ?? p.query);
      }
      const contentType = str(p.contentType).toLowerCase();
      const specifyBody = str(p.specifyBody).toLowerCase();
      const rawContentType = str(p.rawContentType).toLowerCase();
      const jsonBody = p.jsonBody;
      const rawBody = p.body;
      const bodyParameters = p.bodyParameters;
      if (jsonBody !== undefined || contentType === 'json' || specifyBody === 'json') {
        c.bodyType = 'json';
        c.body = n8nValueToString(jsonBody ?? rawBody ?? '');
        hasImportedBody = true;
      } else if (contentType.includes('form') || bodyParameters !== undefined) {
        const pairs = kvFromN8n(bodyParameters);
        c.bodyType = 'form';
        c.body = JSON.stringify(Object.fromEntries(pairs.map((pair) => [pair.name, pair.value])));
        hasImportedBody = true;
      } else if (rawBody !== undefined || contentType === 'raw') {
        c.bodyType = rawContentType.includes('json') ? 'json' : 'text';
        c.body = n8nValueToString(rawBody ?? '');
        hasImportedBody = true;
      }
      // A POST without a body must not inherit the catalog's example JSON body.
      if (!hasImportedBody && !['GET', 'HEAD'].includes(method)) {
        c.bodyType = 'json';
        c.body = '';
      }
      const timeoutMs = num(rec(p.options).timeout, 0);
      if (timeoutMs > 0) c.timeout = Math.max(1, Math.round(timeoutMs / 1000));
      break;
    }

    case 'core.graphql': {
      const endpoint = stripEq(str(p.endpoint ?? p.url)).trim();
      if (endpoint) c.url = endpoint;
      const query = stripEq(str(p.query ?? p.queryText ?? p.graphqlQuery)).trim();
      if (query) c.query = query;
      const variables = n8nValueToString(p.variables ?? p.variablesJson ?? '').trim();
      if (variables) c.variables = stripEq(variables);
      const headers = kvFromN8n(p.headerParameters ?? p.headers);
      if (headers.length > 0) c.headers = headers;
      break;
    }

    case 'core.markdown': {
      const mode = str(p.mode ?? p.operation).toLowerCase();
      c.mode = mode.includes('htmltomarkdown') || mode === 'html' ? 'htmlToMarkdown' : 'markdownToHtml';
      const text = stripEq(str(p.value ?? p.text ?? p.markdown ?? p.html ?? p.content));
      if (text) c.text = text;
      const outputField = str(p.outputField).trim();
      if (outputField) c.outputField = outputField;
      break;
    }

    case 'core.xml': {
      const mode = str(p.mode ?? p.operation).toLowerCase();
      c.operation = mode.includes('build') || mode.includes('jsontoxml') ? 'build' : 'parse';
      const value = stripEq(str(p.value ?? p.data ?? p.xml ?? p.json));
      if (value) c.value = value;
      const rootName = str(p.rootName ?? p.root).trim();
      if (rootName) c.rootName = rootName;
      const outputField = str(p.outputField).trim();
      if (outputField) c.outputField = outputField;
      break;
    }

    case 'core.html': {
      const operation = str(p.operation ?? p.mode).toLowerCase();
      c.operation = operation.includes('link') ? 'links' : operation.includes('title') ? 'title' : 'text';
      const value = stripEq(str(p.value ?? p.data ?? p.html ?? p.content));
      if (value) c.value = value;
      const outputField = str(p.outputField).trim();
      if (outputField) c.outputField = outputField;
      break;
    }

    case 'core.stopError': {
      const message = stripEq(str(p.errorMessage ?? p.message)).trim();
      if (message) c.message = message;
      break;
    }

    case 'core.set': {
      let fields: KeyValue[] = [];
      const assignmentsRaw = rec(p.assignments).assignments ?? p.assignments;
      if (Array.isArray(assignmentsRaw)) {
        fields = assignmentsRaw.flatMap((entry) => {
          const row = rec(entry);
          const name = str(row.name).trim();
          if (!name) return [];
          return [{ name, value: n8nValueToString(row.value) }];
        });
      } else if (isRecord(p.values)) {
        for (const kind of Object.keys(p.values)) {
          fields.push(
            ...kvFromN8n({ values: p.values[kind] }).map((row) => ({
              name: row.name,
              value: row.value,
            })),
          );
        }
      } else if (Array.isArray(p.fields)) {
        fields = kvFromN8n({ parameters: p.fields });
      }
      if (fields.length > 0) c.fields = fields;
      const includeOther =
        p.includeOtherFields !== undefined
          ? Boolean(p.includeOtherFields)
          : p.keepOnlySet !== undefined
            ? !Boolean(p.keepOnlySet)
            : rec(p.options).includeOtherFields !== undefined
              ? Boolean(rec(p.options).includeOtherFields)
              : undefined;
      if (includeOther !== undefined) c.includeOtherFields = includeOther;
      break;
    }

    case 'core.code': {
      c.mode = p.mode === 'runOnceForEachItem' ? 'each' : 'all';
      const code = str(p.jsCode ?? p.functionCode ?? p.code);
      if (code) c.code = stripEq(code);
      break;
    }

    case 'core.merge': {
      const mode = str(p.mode).toLowerCase();
      const combineBy = str(p.combineBy).toLowerCase();
      c.mode = mode === 'combine' || combineBy === 'combinebyposition' || mode === 'combinebyposition' ? 'combineByPosition' : 'append';
      break;
    }

    case 'core.wait': {
      const unit = str(p.unit, 'seconds').toLowerCase();
      const amount = Math.max(0, num(p.amount ?? p.time ?? p.seconds, 1));
      const seconds = unit.startsWith('minute') ? amount * 60 : unit.startsWith('hour') ? amount * 3600 : amount;
      c.seconds = Math.min(60, Math.round(seconds * 100) / 100);
      break;
    }

    case 'core.note': {
      c.text = stripEq(str(p.content ?? p.text));
      c.color = N8N_STICKY_COLORS[Math.round(num(p.color, 1))] ?? 'yellow';
      break;
    }

    case 'core.splitOut': {
      const field = n8nFieldToExpression(p.fieldToSplitOut ?? p.field ?? p.sourceField);
      if (field) c.field = field;
      break;
    }

    case 'core.aggregate': {
      const agg = str(p.aggregate ?? p.mode).toLowerCase();
      if (agg.includes('allitemdata') || agg.includes('collect') || !agg) {
        c.mode = 'collect';
        const dest = str(p.destinationField ?? p.outputField ?? rec(p.fieldsToAggregate).destinationField);
        if (dest) c.outputField = dest;
      } else {
        c.mode = 'collect';
        const first = rec(asArray(rec(p.fieldsToAggregate).fieldToAggregate)[0]);
        const dest = str(first.outputFieldName ?? first.renameField ?? p.destinationField);
        if (dest) c.outputField = dest;
      }
      break;
    }

    case 'core.limit': {
      const max = num(p.maxItems ?? p.max ?? p.limit, 5);
      c.max = Math.max(0, Math.round(max));
      c.from = str(p.keep ?? p.from).toLowerCase().includes('last') ? 'last' : 'first';
      break;
    }

    case 'core.sort': {
      const first = rec(asArray(rec(p.sortFieldsUi).sortField)[0]) || rec(p.sortFieldsUi);
      const field = n8nFieldToExpression(first.fieldName ?? first.field ?? p.field);
      if (field) c.field = field;
      const order = str(first.order ?? p.order, 'desc').toLowerCase();
      c.order = order.startsWith('asc') ? 'asc' : 'desc';
      break;
    }

    case 'core.dedupe': {
      const compare = str(p.compareItems ?? p.compare).toLowerCase();
      if (compare === 'allfields') {
        c.field = '{{ $json }}';
      } else {
        const field = n8nFieldToExpression(p.fieldsToCompare ?? p.field ?? p.compareValue);
        if (field) c.field = field;
      }
      break;
    }

    case 'logic.if':
    case 'logic.filter': {
      const parsed = conditionsFromN8n(p.conditions);
      if (parsed && parsed.conditions.length > 0) {
        c.conditions = parsed.conditions;
        c.combinator = parsed.combinator ?? 'AND';
      }
      break;
    }

    case 'logic.switch': {
      const rulesRoot = rec(p.rules);
      const rules = Array.isArray(rulesRoot.values)
        ? rulesRoot.values
        : Array.isArray(rulesRoot.rules)
          ? rulesRoot.rules
          : Array.isArray(p.rules)
            ? p.rules
            : [];
      let value = '';
      const cases: string[] = [];
      for (const entry of rules) {
        const rule = rec(entry);
        const parsed = conditionsFromN8n(rule.conditions);
        const first = parsed?.conditions[0];
        if (!value && first?.left) value = first.left;
        cases.push(first?.right !== undefined && first.right !== '' ? first.right : str(rule.outputKey));
      }
      if (value) c.value = value;
      if (cases.length > 0) {
        c.case1 = cases[0] ?? '';
        c.case2 = cases[1] ?? '';
        c.case3 = cases[2] ?? '';
      }
      break;
    }

    case 'ai.agent':
    case 'ai.summarize':
    case 'ai.classify':
    case 'ai.extract':
    case 'ai.sentiment':
    case 'ai.translate': {
      const prompt = promptTextFromN8n(p.text ?? p.prompt ?? p.input ?? p.messages ?? p.message ?? p.options);
      const system = promptTextFromN8n(p.systemMessage ?? p.systemPrompt ?? rec(p.options).systemMessage);
      if (type === 'ai.agent') {
        if (prompt) c.prompt = prompt;
        if (system) c.systemPrompt = system;
      } else {
        if (prompt) c.text = prompt;
        if (type === 'ai.classify') {
          const categories = categoriesFromN8n(p.categories);
          if (categories) c.categories = categories;
        }
      }
      break;
    }

    case 'action.slack': {
      const message = n8nValueToString(p.text ?? p.message ?? rec(p.otherOptions).text);
      if (message) c.message = message;
      const url = stripEq(n8nValueToString(p.webhookUrl ?? p.webhookUri)).trim();
      if (url) c.webhookUrl = url;
      break;
    }

    case 'action.discord': {
      const content = n8nValueToString(p.content ?? p.text ?? p.message ?? rec(p.options).content);
      if (content) c.content = content;
      const url = stripEq(n8nValueToString(p.webhookUrl ?? p.webhookUri)).trim();
      if (url) c.webhookUrl = url;
      const username = str(p.username ?? rec(p.options).username).trim();
      if (username) c.username = username;
      break;
    }

    default:
      break;
  }

  return c;
}

/* ----------------------------- Terressamation import ----------------------------- */

function pointFrom(value: unknown, fallback: { x: number; y: number }): { x: number; y: number } {
  if (Array.isArray(value)) {
    const x = Number(value[0]);
    const y = Number(value[1]);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  if (isRecord(value)) {
    const x = Number(value.x);
    const y = Number(value.y);
    if (Number.isFinite(x) && Number.isFinite(y)) return { x, y };
  }
  return fallback;
}

function uniqueName(base: string, used: Set<string>): string {
  const cleaned = base.trim() || 'Node';
  if (!used.has(cleaned)) {
    used.add(cleaned);
    return cleaned;
  }
  let suffix = 2;
  while (used.has(`${cleaned} ${suffix}`)) suffix += 1;
  const next = `${cleaned} ${suffix}`;
  used.add(next);
  return next;
}

function edgeWithHandles(
  sourceNode: WorkflowNode,
  targetNode: WorkflowNode,
  sourceHandleRaw: unknown,
  targetHandleRaw: unknown,
  warnings: string[],
  labels: { source: string; target: string },
): { sourceHandle: string; targetHandle: string } | null {
  const sourceDef = nodeTypeDef(sourceNode);
  const targetDef = nodeTypeDef(targetNode);
  if (!sourceDef || !targetDef) return null;
  const sourceOutputs = getNodeOutputs(sourceNode, sourceDef);
  if (sourceOutputs.length === 0) {
    warnings.push(`Connection from "${labels.source}" was skipped because that node has no output.`);
    return null;
  }
  if (targetDef.inputs.length === 0) {
    warnings.push(`Connection to "${labels.target}" was skipped because that node cannot take an input.`);
    return null;
  }
  const sourceWanted = typeof sourceHandleRaw === 'string' && sourceHandleRaw ? sourceHandleRaw : sourceOutputs[0].id;
  const targetWanted = typeof targetHandleRaw === 'string' && targetHandleRaw ? targetHandleRaw : targetDef.inputs[0].id;
  const sourceMatch = sourceOutputs.find((port) => port.id === sourceWanted);
  const targetMatch = targetDef.inputs.find((port) => port.id === targetWanted);
  return {
    sourceHandle: (sourceMatch ?? sourceOutputs[0]).id,
    targetHandle: (targetMatch ?? targetDef.inputs[0]).id,
  };
}

function importTerressamationWorkflow(data: Dict, opts: { name?: string }, wrapper: boolean): ImportedWorkflow {
  const root = wrapper ? rec(data.workflow) : data;
  if (!Array.isArray(root.nodes)) throw new Error('That Terressamation workflow has no nodes list.');
  checkCounts('nodes', root.nodes.length);
  if (Array.isArray(root.edges)) checkCounts('edges', root.edges.length);

  const warnings: string[] = [];
  const usedNames = new Set<string>();
  const idByOldId = new Map<string, string>();
  const nodes: WorkflowNode[] = [];

  asArray(root.nodes).forEach((raw, index) => {
    const entry = rec(raw);
    const type = str(entry.type);
    let def = type ? getNodeType(type) : undefined;
    let customDef: CustomNodeDef | undefined;
    if (isRecord(entry.customDef)) {
      try {
        const idFromType = type.startsWith('custom.') ? type.slice('custom.'.length) : '';
        customDef = normalizeCustomNodeInput({ ...entry.customDef, id: idFromType || entry.customDef.id });
        def = customNodeTypeDef(customDef);
      } catch {
        customDef = undefined;
        def = undefined;
      }
    }
    const originalName = str(entry.name) || def?.label || `Node ${index + 1}`;
    if (!def) {
      warnings.push(`"${originalName}" (${type || 'unknown type'}) was skipped because Terressamation has no matching node.`);
      return;
    }
    const oldId = str(entry.id);
    const id = newId('node');
    if (oldId) idByOldId.set(oldId, id);
    const fallbackPosition = { x: (index % 4) * 320 + 80, y: Math.floor(index / 4) * 200 + 100 };
    const baseConfig = customDef ? def.defaults : defaultConfigFor(type);
    const config = {
      ...baseConfig,
      ...(isRecord(entry.config) ? (stripDangerousKeys(entry.config) as Dict) : {}),
    };
    const pinnedData = normalizePinnedData(entry.pinnedData);
    const imported: WorkflowNode = {
      id,
      type,
      name: uniqueName(originalName.slice(0, 120), usedNames),
      position: pointFrom(entry.position, fallbackPosition),
      config,
      ...(typeof entry.notes === 'string' && entry.notes ? { notes: entry.notes.slice(0, 4000) } : {}),
      ...(entry.disabled === true ? { disabled: true } : {}),
      ...(isRecord(entry.settings)
        ? { settings: stripDangerousKeys(entry.settings) as WorkflowNode['settings'] }
        : {}),
      ...(pinnedData !== undefined ? { pinnedData } : {}),
      ...(customDef ? { customDef: stripDangerousKeys(customDef) } : {}),
    };
    nodes.push(imported);
  });

  if (nodes.length === 0) throw new Error('No supported nodes were found in that workflow.');

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges: WorkflowEdge[] = [];
  const seen = new Set<string>();

  asArray(root.edges).forEach((raw) => {
    const entry = rec(raw);
    const sourceId = idByOldId.get(str(entry.source)) ?? (nodeById.has(str(entry.source)) ? str(entry.source) : null);
    const targetId = idByOldId.get(str(entry.target)) ?? (nodeById.has(str(entry.target)) ? str(entry.target) : null);
    if (!sourceId || !targetId) {
      warnings.push('A connection pointed to a node that was not imported, so it was skipped.');
      return;
    }
    const sourceNode = nodeById.get(sourceId);
    const targetNode = nodeById.get(targetId);
    if (!sourceNode || !targetNode) return;
    if (sourceId === targetId) {
      warnings.push(`The self-connection on "${sourceNode.name}" was skipped.`);
      return;
    }
    const handles = edgeWithHandles(sourceNode, targetNode, entry.sourceHandle, entry.targetHandle, warnings, {
      source: sourceNode.name,
      target: targetNode.name,
    });
    if (!handles) return;
    const signature = `${sourceId}:${handles.sourceHandle}→${targetId}:${handles.targetHandle}`;
    if (seen.has(signature)) return;
    seen.add(signature);
    edges.push({
      id: newId('edge'),
      source: sourceId,
      sourceHandle: handles.sourceHandle,
      target: targetId,
      targetHandle: handles.targetHandle,
    });
  });

  const rawSettings = rec(root.settings);
  const settings: WorkflowInput['settings'] = {};
  if (rawSettings.errorMode === 'continue' || rawSettings.errorMode === 'stop') settings.errorMode = rawSettings.errorMode;
  if (typeof rawSettings.timezone === 'string' && rawSettings.timezone) settings.timezone = rawSettings.timezone;
  const importedLocale = parseWorkflowLocaleSetting(rawSettings.locale);
  if (importedLocale.ok && importedLocale.value) settings.locale = importedLocale.value;
  if (typeof rawSettings.errorWorkflowId === 'string' && rawSettings.errorWorkflowId) settings.errorWorkflowId = rawSettings.errorWorkflowId;

  const name = (opts.name?.trim() || str(root.name).trim() || 'Imported workflow').slice(0, 120);
  return {
    workflow: {
      name,
      description: str(root.description).slice(0, 600),
      nodes,
      edges,
      tags: asArray(root.tags)
        .filter((tag): tag is string => typeof tag === 'string')
        .map((tag) => tag.slice(0, 40))
        .slice(0, 20),
      settings,
      active: false,
    },
    source: 'terressamation',
    warnings,
  };
}

function countN8nLinks(connections: Dict): number {
  let count = 0;
  for (const rawByType of Object.values(connections)) {
    const byType = rec(rawByType);
    for (const key of Object.keys(byType)) {
      if (key !== 'main') continue;
      for (const targetsRaw of asArray(byType.main)) count += asArray(targetsRaw).length;
    }
  }
  return count;
}

function importN8nWorkflow(data: Dict, opts: { name?: string }): ImportedWorkflow {
  if (!Array.isArray(data.nodes)) throw new Error('That n8n workflow has no nodes list.');
  checkCounts('nodes', data.nodes.length);
  checkCounts('edges', countN8nLinks(rec(data.connections)));

  const warnings: string[] = [];
  const usedNames = new Set<string>();
  const idByOriginalName = new Map<string, string>();
  const nodes: WorkflowNode[] = [];
  let aiSubConnectionsSkipped = false;
  const roundTripRoot = rec(rec(data.meta).terressamation);
  const roundTripNodes = rec(roundTripRoot.nodes);
  const roundTripLocale = parseWorkflowLocaleSetting(rec(roundTripRoot.settings).locale);
  const n8nPinData = rec(data.pinData);

  asArray(data.nodes).forEach((raw, index) => {
    const entry = rec(raw);
    const n8nType = str(entry.type).trim();
    const originalName = str(entry.name).trim() || `${n8nType || 'Node'} ${index + 1}`;
    const roundTrip = rec(roundTripNodes[str(entry.id)]);
    const roundTripType = str(roundTrip.type);
    let roundTripDef = roundTripType ? getNodeType(roundTripType) : undefined;
    let roundTripCustomDef: CustomNodeDef | undefined;
    if (!roundTripDef && roundTripType.startsWith('custom.') && isRecord(roundTrip.customDef)) {
      try {
        roundTripCustomDef = normalizeCustomNodeInput({
          ...roundTrip.customDef,
          id: roundTripType.slice('custom.'.length) || roundTrip.customDef.id,
        });
        roundTripDef = customNodeTypeDef(roundTripCustomDef);
      } catch {
        roundTripCustomDef = undefined;
        roundTripDef = undefined;
      }
    }
    const terressamationType = roundTripDef ? roundTripType : n8nType ? mapN8nType(n8nType) : null;

    if (!terressamationType) {
      warnings.push(
        `"${originalName}" (${n8nType || 'unknown type'}) was skipped because Terressamation has no matching node.`,
      );
      return;
    }

    if (isRecord(entry.credentials) && Object.keys(entry.credentials).length > 0) {
      warnings.push(`Credentials for "${originalName}" were not imported. Reconnect them in Connections.`);
    }

    const baseConfig = roundTripCustomDef && roundTripDef ? roundTripDef.defaults : defaultConfigFor(terressamationType);
    const config = roundTripDef
      ? {
          ...baseConfig,
          ...(isRecord(roundTrip.config) ? (stripDangerousKeys(roundTrip.config) as Dict) : {}),
        }
      : {
          ...defaultConfigFor(terressamationType),
          ...configFromN8n(terressamationType, stripDangerousKeys(rec(entry.parameters))),
        };
    const id = newId('node');
    const position = pointFrom(entry.position, {
      x: (index % 4) * 320 + 80,
      y: Math.floor(index / 4) * 200 + 100,
    });
    const name = uniqueName(originalName.slice(0, 120), usedNames);
    if (idByOriginalName.has(originalName)) {
      warnings.push(`Duplicate node name "${originalName}" in the n8n file. Connections use the first one.`);
    } else {
      idByOriginalName.set(originalName, id);
    }
    const roundTripNotes = typeof roundTrip.notes === 'string' && roundTrip.notes.trim() ? roundTrip.notes.trim() : '';
    const entryNotes = typeof entry.notes === 'string' && entry.notes.trim() ? entry.notes.trim() : '';
    const notes = roundTripDef ? roundTripNotes : entryNotes;
    const rawPinned = roundTrip.pinnedData !== undefined ? roundTrip.pinnedData : n8nPinData[originalName];
    const pinnedData = normalizePinnedData(rawPinned);
    const importedNodeSettings =
      roundTripDef && isRecord(roundTrip.settings)
        ? (stripDangerousKeys(roundTrip.settings) as WorkflowNode['settings'])
        : nodeSettingsFromN8n(entry);

    nodes.push({
      id,
      type: terressamationType,
      name,
      position,
      config,
      ...(notes ? { notes } : {}),
      ...(entry.disabled === true || roundTrip.disabled === true ? { disabled: true } : {}),
      ...(importedNodeSettings ? { settings: importedNodeSettings } : {}),
      ...(pinnedData !== undefined ? { pinnedData } : {}),
      ...(roundTripCustomDef ? { customDef: stripDangerousKeys(roundTripCustomDef) } : {}),
    });
  });

  if (nodes.length === 0) throw new Error('No supported nodes were found in that n8n workflow.');

  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const edges: WorkflowEdge[] = [];
  const seen = new Set<string>();
  const connections = rec(data.connections);

  for (const [sourceName, rawByType] of Object.entries(connections)) {
    const sourceId = idByOriginalName.get(sourceName);
    if (!sourceId) {
      warnings.push(`Connections from "${sourceName}" were skipped because that node was not imported.`);
      continue;
    }
    const sourceNode = nodeById.get(sourceId);
    if (!sourceNode) continue;
    const byType = rec(rawByType);

    for (const key of Object.keys(byType)) {
      if (key !== 'main') {
        if (!aiSubConnectionsSkipped) {
          aiSubConnectionsSkipped = true;
          warnings.push('AI sub-node connections (model, memory, or tools) are not imported. Pick a provider directly in the AI node.');
        }
        continue;
      }
      const outputs = asArray(byType.main);
      outputs.forEach((targetsRaw, outputIndex) => {
        asArray(targetsRaw).forEach((targetRaw) => {
          const target = rec(targetRaw);
          const targetName = str(target.node);
          const targetId = idByOriginalName.get(targetName);
          const targetNode = targetId ? nodeById.get(targetId) : undefined;
          if (!targetName || !targetId || !targetNode) {
            warnings.push(`A connection from "${sourceName}" to missing node "${targetName || 'unknown'}" was skipped.`);
            return;
          }
          if (sourceId === targetId) {
            warnings.push(`The self-connection on "${sourceName}" was skipped.`);
            return;
          }
          const sourceDef = nodeTypeDef(sourceNode);
          const targetDef = nodeTypeDef(targetNode);
          const sourceOutputs = sourceDef ? getNodeOutputs(sourceNode, sourceDef) : [];
          if (!sourceDef || sourceOutputs.length === 0) {
            warnings.push(`A connection from "${sourceName}" was skipped because that node has no output.`);
            return;
          }
          if (!targetDef || targetDef.inputs.length === 0) {
            warnings.push(`A connection to "${targetName}" was skipped because it is a trigger and cannot take an input.`);
            return;
          }
          const sourceHandle = sourceOutputs[Math.min(Math.max(0, outputIndex), sourceOutputs.length - 1)].id;
          const requestedInput = Number(target.index);
          const inputIndex = Number.isFinite(requestedInput) ? Math.min(Math.max(0, Math.floor(requestedInput)), targetDef.inputs.length - 1) : 0;
          const targetHandle = targetDef.inputs[inputIndex].id;
          const signature = `${sourceId}:${sourceHandle}→${targetId}:${targetHandle}`;
          if (seen.has(signature)) return;
          seen.add(signature);
          edges.push({
            id: newId('edge'),
            source: sourceId,
            sourceHandle,
            target: targetId,
            targetHandle,
          });
        });
      });
    }
  }

  const name = (opts.name?.trim() || str(data.name).trim() || 'Imported workflow').slice(0, 120);
  const importedSettings: WorkflowInput['settings'] = { errorMode: 'stop' };
  if (roundTripLocale.ok && roundTripLocale.value) importedSettings.locale = roundTripLocale.value;
  return {
    workflow: {
      name,
      description: '',
      nodes,
      edges,
      tags: [],
      settings: importedSettings,
      active: false,
    },
    source: 'n8n',
    warnings,
  };
}

/* ------------------------------ Entry point ------------------------------- */

/**
 * Import either a Terressamation export (or raw Terressamation workflow) or an n8n workflow export.
 * Returns a new workflow body with fresh ids and warnings for anything skipped.
 */
export function importWorkflowJson(text: string, opts: { name?: string } = {}): ImportedWorkflow {
  if (typeof text !== 'string' || text.length > MAX_IMPORT_BYTES) {
    throw new Error(`That workflow file is too large (maximum ${Math.round(MAX_IMPORT_BYTES / (1024 * 1024))} MB).`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!isRecord(parsed)) throw new Error('That file does not contain a workflow.');
  assertImportShape(parsed);

  const format = str(parsed.format).toLowerCase();
  const wrapperWorkflow = isRecord(parsed.workflow) ? parsed.workflow : null;

  if (format === 'terressamation' || (wrapperWorkflow && Array.isArray(wrapperWorkflow.nodes))) {
    return importTerressamationWorkflow(parsed, opts, Boolean(wrapperWorkflow));
  }

  if (Array.isArray(parsed.nodes)) {
    const nodes = parsed.nodes.map((entry) => rec(entry));
    const hasConnections = isRecord(parsed.connections);
    const looksLikeN8n =
      hasConnections ||
      nodes.some((entry) => {
        const type = str(entry.type).toLowerCase();
        return type.startsWith('n8n-nodes-base.') || type.startsWith('@n8n/');
      });
    if (looksLikeN8n) return importN8nWorkflow(parsed, opts);
    return importTerressamationWorkflow(parsed, opts, false);
  }

  if (wrapperWorkflow && Array.isArray(wrapperWorkflow.nodes)) {
    return importTerressamationWorkflow(parsed, opts, true);
  }

  throw new Error('That file does not contain a Terressamation or n8n workflow.');
}
