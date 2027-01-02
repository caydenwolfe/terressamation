import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { InputError, Store } from './store';
import { runWorkflowWithStore } from './runner';
import { completeChat } from './ai';
import { logError, logHttpRequest, requestLoggingEnabled } from './log';
import { OutboundError, assertOutboundUrl, fetchOutboundText, redactUrl } from './outbound';
import {
  MAX_MODELS_RESPONSE_BYTES,
  MODEL_DISCOVERY_TIMEOUT_MS,
  buildModelsUrl,
  discoveryProviderLabel,
  normalizeAiModelsRequest,
  parseModelList,
  type AiModelsRequest,
  type AiModelsResponse,
} from '../shared/ai-models';
import { blankWorkflow, getTemplate, instantiateTemplate, TEMPLATES } from '../shared/templates';
import { NODE_TYPES, newId } from '../shared/catalog';
import {
  DEFAULT_HMAC_HEADER,
  normalizeHmacHeaderName,
  verifyBasicAuth,
  verifyHmacSignature,
} from '../shared/webhook-auth';
import {
  PUBLIC_LIMIT_ERRORS,
  evaluatePublicLimit,
  publicLimitKey,
} from '../shared/public-limits';
import {
  newWebhookLogId,
  parseWebhookLogFilters,
  sanitizeWebhookBody,
  sanitizeWebhookHeaders,
  sanitizeWebhookQuery,
  type WebhookLogEntry,
  type WebhookOutcome,
} from '../shared/webhook-log';
import type { ApiKeyScope, Execution, FormFieldDef, FormFieldType, Workflow, WorkflowInput, WorkflowNode } from '../shared/types';
import { parseWorkflowLocaleSetting } from '../shared/locale';
import { assertValidEmbeddedCustomDefs } from '../shared/custom-nodes';
import { parseAuditLogFilters, type AuditActor, type AuditLogInput } from '../shared/audit-log';

export interface AppOptions {
  /** Serve a built SPA from this directory (production). */
  staticDir?: string;
  /** When set, the studio UI and internal /api routes require this access key. */
  accessKey?: string;
  /**
   * Trust X-Forwarded-* headers from these proxies (Express "trust proxy" value).
   * Falls back to TERRESSAMATION_TRUST_PROXY. Leave unset when clients connect directly.
   */
  trustProxy?: string | number | boolean | string[];
}

const MODES = ['manual', 'webhook', 'schedule', 'test', 'form', 'chat', 'error'];
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const SENSITIVE_HEADER_EXACT = new Set([
  'authorization',
  'proxy-authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'x-terressamation-key',
  'x-webhook-token',
  'x-terressamation-signature',
]);
const SENSITIVE_NAME_PATTERN = /(auth|token|secret|api[-_]?key|cookie|session|password|passwd|passphrase|credential)/i;
const SENSITIVE_SEGMENTS = new Set([
  'key',
  'keys',
  'apikey',
  'sig',
  'signature',
  'pwd',
  'passwd',
  'passphrase',
  'credential',
  'credentials',
  'creds',
  'code',
  'otp',
  'pin',
]);

/** True for header/query names that commonly carry secrets, such as key, api_key, signature, pwd, or auth code. */
function isSensitiveName(rawName: string): boolean {
  const lower = rawName.toLowerCase();
  if (SENSITIVE_HEADER_EXACT.has(lower) || SENSITIVE_NAME_PATTERN.test(lower)) return true;
  const spaced = rawName.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
  const segments = spaced.split(/[^a-z0-9]+/).filter(Boolean);
  const last = segments[segments.length - 1] ?? '';
  if (SENSITIVE_SEGMENTS.has(last)) return true;
  return /(?:^|[-_])(?:access|secret|private|public|client|app|api|master|signing|encryption|license|webhook|auth)key$/.test(
    spaced,
  );
}
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
]);

interface RateRule {
  windowMs: number;
  max: number;
}

const RATE_RULES = {
  api: { windowMs: 60_000, max: 900 },
  webhooks: { windowMs: 60_000, max: 120 },
  forms: { windowMs: 60_000, max: 60 },
  chat: { windowMs: 60_000, max: 30 },
  apiV1: { windowMs: 60_000, max: 300 },
  unlockFail: { windowMs: 5 * 60_000, max: 8 },
  authAuditFail: { windowMs: 60_000, max: 20 },
} satisfies Record<string, RateRule>;

function createRateLimiter() {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  const prune = (now: number) => {
    if (buckets.size < 4000) return;
    for (const [key, entry] of buckets) {
      if (entry.resetAt <= now) buckets.delete(key);
    }
  };
  const peek = (bucket: string, ip: string, now = Date.now()) => {
    const entry = buckets.get(`${bucket}:${ip}`);
    if (!entry || entry.resetAt <= now) return null;
    return entry;
  };
  return {
    hit(bucket: string, rule: RateRule, ip: string): { allowed: boolean; retryAfterSec: number } {
      const now = Date.now();
      prune(now);
      const key = `${bucket}:${ip}`;
      const current = peek(bucket, ip, now);
      if (!current) {
        buckets.set(key, { count: 1, resetAt: now + rule.windowMs });
        return { allowed: true, retryAfterSec: 0 };
      }
      current.count += 1;
      return {
        allowed: current.count <= rule.max,
        retryAfterSec: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
      };
    },
    isLimited(bucket: string, rule: RateRule, ip: string): boolean {
      const current = peek(bucket, ip);
      return Boolean(current && current.count > rule.max);
    },
    retryAfterSec(bucket: string, ip: string): number {
      const current = peek(bucket, ip);
      if (!current) return 1;
      return Math.max(1, Math.ceil((current.resetAt - Date.now()) / 1000));
    },
    reset(bucket: string, ip: string): void {
      buckets.delete(`${bucket}:${ip}`);
    },
  };
}

type RateLimiter = ReturnType<typeof createRateLimiter>;

function hasSegmentPrefix(pathname: string, segment: string): boolean {
  return pathname === segment || pathname.startsWith(`${segment}/`);
}

/** Routes reachable without the studio access key. Each has its own auth or is public by design. */
function isPublicApiPath(pathname: string): boolean {
  return (
    pathname === '/health' ||
    pathname === '/session' ||
    hasSegmentPrefix(pathname, '/webhooks') ||
    hasSegmentPrefix(pathname, '/forms') ||
    hasSegmentPrefix(pathname, '/chat') ||
    hasSegmentPrefix(pathname, '/v1')
  );
}

function isTrustProxyEntry(entry: string): boolean {
  if (!entry) return false;
  if (['loopback', 'linklocal', 'uniquelocal'].includes(entry.toLowerCase())) return true;
  if (/^(?:\d{1,3}\.){3}\d{1,3}(?:\/\d{1,2})?$/.test(entry)) return true;
  return /^[0-9a-fA-F:]+(?:\/\d{1,3})?$/.test(entry) && entry.includes(':');
}

/** Parse TERRESSAMATION_TRUST_PROXY into an Express "trust proxy" value. Never trusts every proxy by accident. */
function parseTrustProxy(value: unknown): string | number | string[] | undefined {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return undefined;
    const hops = Math.trunc(value);
    return hops > 0 && hops <= 10 ? hops : undefined;
  }
  if (Array.isArray(value)) {
    const entries = value.map((entry) => String(entry).trim()).filter(isTrustProxyEntry);
    return entries.length > 0 ? entries : undefined;
  }
  if (typeof value !== 'string') return undefined;
  const raw = value.trim();
  if (!raw || /^(false|0|true)$/i.test(raw)) return undefined;
  if (/^\d+$/.test(raw)) {
    const hops = Number(raw);
    return hops > 0 && hops <= 10 ? hops : undefined;
  }
  const entries = raw.split(',').map((entry) => entry.trim()).filter(isTrustProxyEntry);
  if (entries.length === 0) return undefined;
  return entries.length === 1 ? entries[0] : entries;
}

/** True only when the direct socket peer is covered by the configured trust proxy list. */
function requestFromTrustedProxy(req: Request): boolean {
  const trustFn = req.app.get('trust proxy fn') as ((address: string, hop: number) => boolean) | undefined;
  if (typeof trustFn !== 'function') return false;
  const address = req.socket.remoteAddress;
  if (!address) return false;
  try {
    return trustFn(address, 0) === true;
  } catch {
    return false;
  }
}

function sameOriginRequest(req: Request, trustProxyConfigured: boolean): boolean {
  const fetchSite = req.headers['sec-fetch-site'];
  if (typeof fetchSite === 'string') {
    // Browsers set this header themselves and scripts cannot change it. Trust it
    // for same-origin calls so proxies that rewrite Host do not break the UI.
    if (fetchSite === 'same-origin') return true;
    if (fetchSite === 'cross-site' || fetchSite === 'same-site') return false;
  }
  const origin = req.headers.origin;
  if (!origin) return true;
  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }
  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') return false;
  const protocol = req.protocol === 'https' ? 'https:' : 'http:';
  if (originUrl.protocol !== protocol) return false;

  const rawHosts: string[] = [];
  if (typeof req.headers.host === 'string') rawHosts.push(req.headers.host);
  // X-Forwarded-Host is client-controlled unless the request came through a configured trusted proxy.
  if (trustProxyConfigured && requestFromTrustedProxy(req)) {
    const forwarded = req.headers['x-forwarded-host'];
    if (typeof forwarded === 'string') rawHosts.push(...forwarded.split(','));
  }
  const normalize = (value: string) => {
    const lower = value.trim().toLowerCase();
    if (protocol === 'https:' && lower.endsWith(':443')) return lower.slice(0, -4);
    if (protocol === 'http:' && lower.endsWith(':80')) return lower.slice(0, -3);
    return lower;
  };
  const originHost = normalize(originUrl.host);
  return rawHosts.map(normalize).filter(Boolean).some((host) => host === originHost);
}

function suppliedAccessKey(req: Request): string {
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string' && /^Bearer\s+/i.test(authorization)) {
    return authorization.replace(/^Bearer\s+/i, '').trim();
  }
  const header = req.headers['x-terressamation-key'];
  return Array.isArray(header) ? header[0] ?? '' : header ?? '';
}

function redactHeaders(headers: Record<string, unknown>, extraNames: string[] = []): Record<string, unknown> {
  const extra = new Set(extraNames.map((name) => name.toLowerCase()).filter(Boolean));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    if (extra.has(lower) || isSensitiveName(key)) {
      out[key] = '[redacted]';
    } else {
      out[key] = value;
    }
  }
  return out;
}

function applyResponseHeaders(res: Response, headers: Record<string, string> | undefined): void {
  if (!headers) return;
  for (const [rawName, rawValue] of Object.entries(headers)) {
    const name = rawName.trim();
    if (!HEADER_NAME.test(name) || HOP_BY_HOP_HEADERS.has(name.toLowerCase())) continue;
    const value = String(rawValue ?? '');
    if (/[\r\n]/.test(value)) continue;
    res.setHeader(name, value);
  }
}
const FORM_FIELD_TYPES: FormFieldType[] = ['text', 'email', 'textarea', 'number', 'select', 'checkbox'];
const DEFAULT_FORM_FIELDS: FormFieldDef[] = [
  { name: 'name', label: 'Name', type: 'text', required: true },
  { name: 'email', label: 'Email', type: 'email', required: true },
  { name: 'message', label: 'How can we help?', type: 'textarea', required: true },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function bodyOf(req: Request): Record<string, unknown> {
  if (req.body === undefined || req.body === null) return {};
  if (!isRecord(req.body)) throw new InputError('Request body must be a JSON object.');
  return req.body;
}

function assertNodes(value: unknown): asserts value is Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new InputError('nodes must be an array.');
  if (value.length > 300) throw new InputError('A workflow can have at most 300 nodes.');
  for (const node of value) {
    if (!isRecord(node) || typeof node.type !== 'string' || !node.type.trim()) {
      throw new InputError('Every node needs a type.');
    }
  }
  try {
    assertValidEmbeddedCustomDefs(value);
  } catch (err) {
    throw new InputError(err instanceof Error ? err.message : 'Embedded custom API node is not valid.');
  }
}

function assertEdges(value: unknown): asserts value is Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new InputError('edges must be an array.');
  if (value.length > 600) throw new InputError('A workflow can have at most 600 connections.');
  for (const edge of value) {
    if (!isRecord(edge) || typeof edge.source !== 'string' || typeof edge.target !== 'string') {
      throw new InputError('Every edge needs a source and a target.');
    }
  }
}

function validatePatch(store: Store, raw: Record<string, unknown>): Partial<WorkflowInput> {
  const patch: Partial<WorkflowInput> = {};
  if ('name' in raw) {
    if (typeof raw.name !== 'string') throw new InputError('Workflow name must be text.');
    if (!raw.name.trim()) throw new InputError('Workflow name cannot be empty.');
    patch.name = raw.name.trim().slice(0, 120);
  }
  if ('description' in raw) {
    if (typeof raw.description !== 'string') throw new InputError('Description must be text.');
    patch.description = raw.description.slice(0, 600);
  }
  if ('nodes' in raw) {
    assertNodes(raw.nodes);
    patch.nodes = raw.nodes as unknown as WorkflowInput['nodes'];
  }
  if ('edges' in raw) {
    assertEdges(raw.edges);
    patch.edges = raw.edges as unknown as WorkflowInput['edges'];
  }
  if ('active' in raw) {
    if (typeof raw.active !== 'boolean') throw new InputError('active must be true or false.');
    patch.active = raw.active;
  }
  if ('tags' in raw) {
    if (!Array.isArray(raw.tags) || raw.tags.some((tag) => typeof tag !== 'string')) {
      throw new InputError('tags must be an array of text labels.');
    }
    patch.tags = raw.tags
      .slice(0, 12)
      .map((tag) => (tag as string).trim().slice(0, 40))
      .filter(Boolean);
  }
  if ('settings' in raw) {
    if (!isRecord(raw.settings)) throw new InputError('settings must be an object.');
    const settings: WorkflowInput['settings'] = {};
    if ('errorMode' in raw.settings) {
      if (raw.settings.errorMode !== 'stop' && raw.settings.errorMode !== 'continue') {
        throw new InputError('settings.errorMode must be "stop" or "continue".');
      }
      settings.errorMode = raw.settings.errorMode;
    }
    if ('timezone' in raw.settings) {
      if (raw.settings.timezone === null) {
        settings.timezone = '';
      } else if (typeof raw.settings.timezone === 'string') {
        settings.timezone = raw.settings.timezone.trim().slice(0, 64);
      } else {
        throw new InputError('settings.timezone must be an IANA timezone name or blank.');
      }
    }
    if ('locale' in raw.settings) {
      const parsed = parseWorkflowLocaleSetting(raw.settings.locale);
      if (!parsed.ok) throw new InputError(parsed.error);
      settings.locale = parsed.value;
    }
    if ('errorWorkflowId' in raw.settings) {
      if (typeof raw.settings.errorWorkflowId !== 'string') {
        throw new InputError('settings.errorWorkflowId must be a workflow id.');
      }
      settings.errorWorkflowId = raw.settings.errorWorkflowId.trim().slice(0, 80);
    }
    if ('timeoutMs' in raw.settings) {
      const value = raw.settings.timeoutMs;
      if (value === null || value === '' || value === 0) {
        settings.timeoutMs = 0;
      } else if (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= 1000 &&
        value <= 600000
      ) {
        settings.timeoutMs = value;
      } else {
        throw new InputError(
          'settings.timeoutMs must be a whole number of milliseconds between 1,000 and 600,000, or 0 to clear.',
        );
      }
    }
    patch.settings = settings;
  }
  if ('folderId' in raw) {
    const folderId = store.resolveFolderId(raw.folderId);
    if (folderId !== undefined) patch.folderId = folderId;
  }
  return patch;
}

function clampLimit(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(200, Math.max(1, Math.trunc(num)));
}

/** Map an /api/v1 request (path relative to the mount) to the scope it needs. */
function requiredV1Scope(method: string, pathname: string): ApiKeyScope {
  const upper = method.toUpperCase();
  if (upper === 'GET' || upper === 'HEAD') return 'read';
  const clean = pathname.replace(/\/+$/, '') || '/';
  if (upper === 'POST' && (/^\/workflows\/[^/]+\/run$/.test(clean) || /^\/executions\/[^/]+\/retry$/.test(clean))) {
    return 'run';
  }
  return 'write';
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? 'Unknown error');
}

const REQUEST_ID_RE = /^[A-Za-z0-9._-]{8,64}$/;
const STATIC_ASSET_PATH_RE = /\.(?:js|mjs|css|map|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|otf|eot|webmanifest|txt|xml|yaml|yml)$/i;

/** Static asset GETs are too noisy for request logs; API and page requests are kept. */
function skipRequestLog(req: Request): boolean {
  if (req.path.startsWith('/api')) return false;
  if (req.method === 'GET' || req.method === 'HEAD') {
    if (STATIC_ASSET_PATH_RE.test(req.path)) return true;
    if (req.path === '/favicon.ico' || req.path === '/manifest.webmanifest') return true;
  }
  return false;
}

function responseRequestId(res: Response): string | undefined {
  const value = res.locals.requestId;
  return typeof value === 'string' && value ? value : undefined;
}

function requestPathForLog(req: Request): string {
  // Use req.path (never req.originalUrl) so query-string values never enter logs.
  return String(req.path ?? '').slice(0, 300);
}

function logPathOf(req: Request, res: Response): string {
  // Mounted routers (for example /api/webhooks) rewrite req.path during routing.
  // Prefer the full path captured at the start of the request.
  return typeof res.locals.logPath === 'string' ? res.locals.logPath : requestPathForLog(req);
}

function envText(key: string): string | undefined {
  const value = process.env[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** Extensionless build and tool files are probes, not app routes. */
const NON_APP_ARTIFACTS = new Set([
  'dockerfile',
  'docker-compose',
  'makefile',
  'procfile',
  'jenkinsfile',
  'vagrantfile',
  'brewfile',
  'gemfile',
  'rakefile',
  'gulpfile',
  'gruntfile',
]);

/**
 * Only plain app routes get the SPA shell. Dotfiles, dot segments, missing
 * assets, and file-like paths return 404 so probes stay unambiguous.
 */
function isSpaShellPath(pathname: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (!decoded.startsWith('/') || decoded.includes('\\') || decoded.includes('\u0000')) return false;
  const trimmed = decoded.replace(/\/+$/, '');
  if (!trimmed) return true;
  const segments = trimmed.split('/').slice(1);
  if (segments.some((part) => !part || part === '.' || part === '..' || part.startsWith('.'))) return false;
  if (segments[0] === 'assets') return false;
  const lastSegment = segments[segments.length - 1] ?? '';
  if (NON_APP_ARTIFACTS.has(lastSegment.toLowerCase())) return false;
  return !/\.[A-Za-z0-9]{1,12}$/.test(lastSegment);
}

/** Express 5 types path params as string | string[]; our routes only use single params. */
function param(req: Request, key: string): string {
  const value = req.params[key];
  return Array.isArray(value) ? (value[0] ?? '') : (value ?? '');
}

const wrap = (
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown> | unknown,
): RequestHandler => {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
};

function safeEqual(a: string, b: string): boolean {
  const left = createHash('sha256').update(a).digest();
  const right = createHash('sha256').update(b).digest();
  return left.equals(right);
}

const CORS_HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const BASE_CORS_HEADERS = [
  'Content-Type',
  'Authorization',
  'X-API-Key',
  'X-Webhook-Token',
  'X-Terressamation-Signature',
];

function allowCors(res: Response, extraHeaders: readonly string[] = []): void {
  const allowed = [...BASE_CORS_HEADERS];
  const seen = new Set(allowed.map((name) => name.toLowerCase()));
  for (const raw of extraHeaders) {
    const name = String(raw ?? '').trim();
    if (!name || name.length > 80 || !CORS_HEADER_NAME_RE.test(name)) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    allowed.push(name);
    if (allowed.length >= 50) break;
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', allowed.join(', '));
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
}

/** Custom auth and signature header names configured on Live webhooks for this path. */
function webhookCorsHeaders(store: Store, token: string): string[] {
  if (!token) return [];
  const names: string[] = [];
  for (const workflow of store.listWorkflows()) {
    if (!workflow.active) continue;
    for (const node of workflow.nodes) {
      if (node.type !== 'trigger.webhook' || node.disabled) continue;
      if (cleanPath(node.config.path) !== token) continue;
      const auth = String(node.config.auth ?? 'none');
      if (auth === 'header') {
        names.push(String(node.config.authHeader ?? 'X-Webhook-Token').trim());
      }
      if (auth === 'hmac') names.push(normalizeHmacHeaderName(node.config.hmacHeader));
    }
  }
  return names;
}

function cleanPath(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/^\/+|\/+$/g, '');
}

function findActiveTrigger(
  store: Store,
  type: string,
  publicPath: string,
): { workflow: Workflow; node: WorkflowNode } | undefined {
  for (const workflow of store.listWorkflows()) {
    if (!workflow.active) continue;
    for (const node of workflow.nodes) {
      if (node.type !== type || node.disabled) continue;
      if (cleanPath(node.config.path) === publicPath) return { workflow, node };
    }
  }
  return undefined;
}

function parseFormFields(raw: unknown): FormFieldDef[] {
  let source: unknown = raw;
  if (typeof source === 'string') {
    try {
      source = JSON.parse(source);
    } catch {
      source = [];
    }
  }
  if (!Array.isArray(source)) return [];
  const fields: FormFieldDef[] = [];
  const used = new Set<string>();
  for (const entry of source.slice(0, 25)) {
    if (!isRecord(entry)) continue;
    const name = String(entry.name ?? '')
      .trim()
      .replace(/[^A-Za-z0-9_]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 48);
    if (!name || used.has(name)) continue;
    used.add(name);
    const type = FORM_FIELD_TYPES.includes(entry.type as FormFieldType)
      ? (entry.type as FormFieldType)
      : 'text';
    const label = String(entry.label ?? name).trim().slice(0, 100) || name;
    const field: FormFieldDef = { name, label, type };
    if (entry.required === true) field.required = true;
    if (typeof entry.placeholder === 'string' && entry.placeholder.trim()) {
      field.placeholder = entry.placeholder.trim().slice(0, 120);
    }
    if (type === 'select') {
      const options = Array.isArray(entry.options)
        ? entry.options.map((option) => String(option).trim()).filter(Boolean).slice(0, 20)
        : typeof entry.options === 'string'
          ? entry.options.split(',').map((option) => option.trim()).filter(Boolean).slice(0, 20)
          : [];
      if (options.length === 0) options.push('Option 1', 'Option 2');
      field.options = options;
    }
    fields.push(field);
  }
  return fields;
}

function formSchemaFor(node: WorkflowNode) {
  const fields = parseFormFields(node.config.fields);
  return {
    path: cleanPath(node.config.path),
    title: String(node.config.title ?? 'Form').slice(0, 120) || 'Form',
    description: String(node.config.description ?? '').slice(0, 600),
    fields: fields.length > 0 ? fields : DEFAULT_FORM_FIELDS,
    submitLabel: String(node.config.submitLabel ?? 'Send').slice(0, 40) || 'Send',
    successMessage: String(node.config.successMessage ?? 'Thanks — your reply is in.').slice(0, 300),
  };
}

function validateSubmission(fields: FormFieldDef[], raw: Record<string, unknown>): Record<string, unknown> {
  const submission: Record<string, unknown> = {};
  for (const field of fields) {
    const value = Object.prototype.hasOwnProperty.call(raw, field.name) ? raw[field.name] : undefined;
    const type = field.type ?? 'text';
    if (type === 'checkbox') {
      const checked = value === true || value === 'true' || value === 'on' || value === 1 || value === '1' || value === 'yes';
      if (field.required && !checked) throw new InputError(`Please tick “${field.label}”.`);
      submission[field.name] = checked;
      continue;
    }
    const text = value === undefined || value === null ? '' : String(value).trim();
    if (!text) {
      if (field.required) throw new InputError(`Please fill in “${field.label}”.`);
      if (value !== undefined) submission[field.name] = '';
      continue;
    }
    if (text.length > 5000) throw new InputError(`“${field.label}” is too long (5,000 characters max).`);
    if (type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
      throw new InputError(`Please enter a valid email address in “${field.label}”.`);
    }
    if (type === 'number') {
      const num = Number(text);
      if (!Number.isFinite(num)) throw new InputError(`“${field.label}” must be a number.`);
      submission[field.name] = num;
      continue;
    }
    if (type === 'select' && field.options && !field.options.includes(text)) {
      throw new InputError(`Choose one of the options for “${field.label}”.`);
    }
    submission[field.name] = text;
  }
  return submission;
}

function replyFromExecution(execution: Execution): string {
  const responseBody = execution.response?.body;
  if (typeof responseBody === 'string' && responseBody.trim()) return responseBody.trim();
  if (isRecord(responseBody)) {
    for (const key of ['reply', 'text', 'answer', 'message', 'output']) {
      if (typeof responseBody[key] === 'string' && (responseBody[key] as string).trim()) {
        return (responseBody[key] as string).trim();
      }
    }
  }
  const first = execution.output[0]?.json ?? {};
  for (const key of ['reply', 'text', 'answer', 'message', 'output', 'summary', 'translation', 'post', 'brief', 'email']) {
    const value = first[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return 'The workflow finished without a text reply.';
}

function createWorkflowFromBody(store: Store, body: Record<string, unknown>): Workflow {
  if (typeof body.templateId === 'string' && body.templateId.trim()) {
    const template = getTemplate(body.templateId.trim());
    if (!template) throw new InputError(`Unknown template: ${body.templateId}`);
    const workflow = instantiateTemplate(template, newId('wf'));
    if (typeof body.name === 'string' && body.name.trim()) workflow.name = body.name.trim().slice(0, 120);
    if (typeof body.description === 'string') workflow.description = body.description.slice(0, 600);
    const folderId = store.resolveFolderId(body.folderId);
    if (folderId) workflow.folderId = folderId;
    return store.createWorkflow(workflow);
  }
  if (isRecord(body.workflow)) {
    const raw = body.workflow;
    if ('nodes' in raw) assertNodes(raw.nodes);
    if ('edges' in raw) assertEdges(raw.edges);
    const name = (
      (typeof body.name === 'string' && body.name.trim()) ||
      (typeof raw.name === 'string' && raw.name.trim()) ||
      'Imported workflow'
    ).slice(0, 120);
    const description = (
      typeof body.description === 'string'
        ? body.description
        : typeof raw.description === 'string'
          ? raw.description
          : ''
    ).slice(0, 600);
    const folderId = 'folderId' in body ? store.resolveFolderId(body.folderId) : store.resolveFolderId(raw.folderId);
    // store.createWorkflow forces server-controlled id, createdAt, and updatedAt values.
    return store.createWorkflow({
      ...raw,
      id: newId('wf'),
      name,
      description,
      active: false,
      nodes: Array.isArray(raw.nodes) ? raw.nodes : [],
      edges: Array.isArray(raw.edges) ? raw.edges : [],
      tags: Array.isArray(raw.tags) ? raw.tags.filter((t): t is string => typeof t === 'string') : [],
      settings: isRecord(raw.settings) ? raw.settings : {},
      folderId: folderId ?? null,
    });
  }
  const workflow = blankWorkflow(newId('wf'));
  if (typeof body.name === 'string' && body.name.trim()) workflow.name = body.name.trim().slice(0, 120);
  if (typeof body.description === 'string') workflow.description = body.description.slice(0, 600);
  const folderId = store.resolveFolderId(body.folderId);
  if (folderId) workflow.folderId = folderId;
  return store.createWorkflow(workflow);
}

export function createApp(store: Store, options: AppOptions = {}): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('json escape', true);

  /* -------------------------- Request IDs + logs ------------------------- */
  app.use((req, res, next) => {
    const started = process.hrtime.bigint();
    const incoming = req.headers['x-request-id'];
    const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
    const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
    const requestId = REQUEST_ID_RE.test(trimmed) ? trimmed : randomUUID();
    const logPath = requestPathForLog(req);
    const logThisRequest = !skipRequestLog(req);
    res.locals.requestId = requestId;
    res.locals.logPath = logPath;
    res.setHeader('x-request-id', requestId);
    res.on('finish', () => {
      if (!requestLoggingEnabled() || !logThisRequest) return;
      try {
        const elapsedMs = Number(process.hrtime.bigint() - started) / 1_000_000;
        logHttpRequest({
          requestId,
          method: req.method,
          path: logPath,
          status: res.statusCode,
          durationMs: Math.round(elapsedMs * 10) / 10,
        });
      } catch {
        // Logging must never break a response.
      }
    });
    next();
  });

  // Rate limits, client IPs, and origin checks only trust X-Forwarded-* when the operator sets this explicitly.
  const trustProxy = parseTrustProxy(options.trustProxy ?? process.env.TERRESSAMATION_TRUST_PROXY);
  if (trustProxy !== undefined) app.set('trust proxy', trustProxy);
  const trustProxyConfigured = trustProxy !== undefined;

  const accessKey = options.accessKey?.trim() || '';
  const accessKeyHash = accessKey ? createHash('sha256').update(accessKey).digest() : null;
  const limiter = createRateLimiter();
  const clientIp = (req: Request): string => req.ip ?? req.socket.remoteAddress ?? 'unknown';
  const accessKeyIsValid = (req: Request): boolean => {
    if (!accessKeyHash) return true;
    const supplied = suppliedAccessKey(req);
    if (!supplied) return false;
    const digest = createHash('sha256').update(supplied).digest();
    return digest.length === accessKeyHash.length && timingSafeEqual(digest, accessKeyHash);
  };
  const limit = (bucket: string, rule: RateRule): RequestHandler => (req, res, next) => {
    const result = limiter.hit(bucket, rule, clientIp(req));
    if (result.allowed) {
      next();
      return;
    }
    res.setHeader('Retry-After', String(result.retryAfterSec));
    res.status(429).json({ error: 'Too many requests. Wait a moment and try again.' });
  };
  const recordAudit = (
    res: Response,
    input: Omit<AuditLogInput, 'actor' | 'requestId'>,
    actor?: AuditActor,
  ): void => {
    try {
      const requestId = typeof res.locals.requestId === 'string' ? res.locals.requestId : responseRequestId(res);
      store.addAuditLog({
        ...input,
        actor: actor ?? (res.locals.apiKey ? 'api_key' : 'studio'),
        ...(requestId ? { requestId } : {}),
      });
    } catch {
      // Audit logging must never break a request.
    }
  };
  const recordWorkflowAudit = (
    res: Response,
    event: AuditLogInput['event'],
    workflow: Pick<Workflow, 'id' | 'name'>,
    detail: string,
    actor?: AuditActor,
  ): void => {
    recordAudit(
      res,
      {
        event,
        outcome: 'success',
        targetType: 'workflow',
        targetId: workflow.id,
        targetName: workflow.name,
        detail,
      },
      actor,
    );
  };
  const recordWorkflowUpdate = (
    res: Response,
    before: Pick<Workflow, 'active' | 'id' | 'name'>,
    after: Pick<Workflow, 'active' | 'id' | 'name'>,
    patch: Partial<WorkflowInput>,
    actor?: AuditActor,
  ): void => {
    const changed = Object.keys(patch)
      .filter((key) => key !== 'active')
      .sort();
    if (changed.length > 0) {
      recordWorkflowAudit(
        res,
        'workflow.updated',
        after,
        `Updated workflow (${changed.join(', ')}).`,
        actor,
      );
    }
    const published = patch.active === true && !before.active;
    const unpublished = patch.active === false && before.active;
    if (published) recordWorkflowAudit(res, 'workflow.published', after, 'Published workflow.', actor);
    if (unpublished) recordWorkflowAudit(res, 'workflow.unpublished', after, 'Unpublished workflow.', actor);
    if (changed.length === 0 && !published && !unpublished) {
      recordWorkflowAudit(res, 'workflow.updated', after, 'Saved workflow.', actor);
    }
  };
  const sendLocked = (req: Request, res: Response, wrongKey: boolean): void => {
    if (!wrongKey) {
      res.status(401).json({
        error: 'This studio is locked. Enter the access key to continue.',
        code: 'access_key_required',
      });
      return;
    }
    const ip = clientIp(req);
    if (limiter.isLimited('unlock-fail', RATE_RULES.unlockFail, ip)) {
      res.setHeader('Retry-After', String(limiter.retryAfterSec('unlock-fail', ip)));
      res.status(429).json({
        error: 'Too many wrong access keys. Wait a few minutes and try again.',
        code: 'access_key_required',
      });
      return;
    }
    const result = limiter.hit('unlock-fail', RATE_RULES.unlockFail, ip);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      res.status(429).json({
        error: 'Too many wrong access keys. Wait a few minutes and try again.',
        code: 'access_key_required',
      });
      return;
    }
    const pathOnly = req.originalUrl.split('?')[0].slice(0, 100);
    recordAudit(
      res,
      {
        event: 'auth.failed',
        outcome: 'failure',
        targetType: 'request',
        targetName: `${req.method} ${pathOnly}`,
        detail: 'Rejected studio access key.',
      },
      'studio',
    );
    res.status(401).json({ error: 'That access key is not correct.', code: 'access_key_required' });
  };

  /* --------------------------- Security headers -------------------------- */
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    // Browsers ignore HSTS over plain HTTP; it protects HTTPS deployments behind a TLS proxy.
    // includeSubDomains is opt-in because it breaks sibling subdomains without HTTPS.
    const hstsSubdomains = ['1', 'true', 'yes'].includes(
      (envText('TERRESSAMATION_HSTS_INCLUDE_SUBDOMAINS') ?? '').toLowerCase(),
    );
    res.setHeader(
      'Strict-Transport-Security',
      hstsSubdomains ? 'max-age=31536000; includeSubDomains' : 'max-age=31536000',
    );
    if (options.staticDir) {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
      );
    } else {
      res.setHeader('Content-Security-Policy', "frame-ancestors 'none'");
    }
    next();
  });
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  /* ------------------------------ Rate limits ---------------------------- */
  app.use('/api', limit('api', RATE_RULES.api));
  app.use('/api/webhooks', limit('webhooks', RATE_RULES.webhooks));
  app.use('/api/forms', limit('forms', RATE_RULES.forms));
  app.use('/api/chat', limit('chat', RATE_RULES.chat));
  app.use('/api/v1', limit('api-v1', RATE_RULES.apiV1));

  /* -------------------------------- Health ------------------------------- */
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'terressamation', version: '1.10.0', time: new Date().toISOString() });
  });

  /* ------------------------------- Session ------------------------------- */
  app.get('/api/session', (req, res) => {
    if (!accessKeyHash) {
      res.json({ locked: false, unlocked: true });
      return;
    }
    const ip = clientIp(req);
    // Check the key first: the right key must keep working even after an attacker fills the wrong-key bucket.
    if (accessKeyIsValid(req)) {
      limiter.reset('unlock-fail', ip);
      res.json({ locked: true, unlocked: true });
      return;
    }
    if (limiter.isLimited('unlock-fail', RATE_RULES.unlockFail, ip)) {
      res.setHeader('Retry-After', String(limiter.retryAfterSec('unlock-fail', ip)));
      res.status(429).json({
        error: 'Too many wrong access keys. Wait a few minutes and try again.',
        code: 'access_key_required',
      });
      return;
    }
    if (suppliedAccessKey(req)) {
      sendLocked(req, res, true);
      return;
    }
    res.json({ locked: true, unlocked: false });
  });

  /* --------------------------- Access gate + CSRF ------------------------ */
  app.use('/api', (req, res, next) => {
    if (!accessKeyHash || isPublicApiPath(req.path)) {
      next();
      return;
    }
    if (accessKeyIsValid(req)) {
      limiter.reset('unlock-fail', clientIp(req));
      next();
      return;
    }
    sendLocked(req, res, Boolean(suppliedAccessKey(req)));
  });
  app.use('/api', (req, res, next) => {
    if (SAFE_METHODS.has(req.method) || isPublicApiPath(req.path)) {
      next();
      return;
    }
    if (!sameOriginRequest(req, trustProxyConfigured)) {
      res.status(403).json({ error: 'Cross-origin requests are not allowed on studio routes.' });
      return;
    }
    next();
  });

  /* -------------------------- Public API v1 key auth ---------------------- */
  // Check the API key before any JSON body parser runs, so unauthenticated
  // requests get 401 before the body is read or size-checked.
  const recordFailedApiAuth = (req: Request, res: Response, detail: string): void => {
    try {
      const limit = limiter.hit('audit-auth-fail', RATE_RULES.authAuditFail, clientIp(req));
      if (!limit.allowed) return;
    } catch {
      return;
    }
    const auditPath = req.originalUrl.split('?')[0].slice(0, 100);
    recordAudit(
      res,
      {
        event: 'auth.failed',
        outcome: 'failure',
        targetType: 'api',
        targetName: `${req.method} ${auditPath}`,
        detail,
      },
      'api_key',
    );
  };
  app.use('/api/v1', (req, res, next) => {
    let raw = '';
    const authorization = req.headers.authorization;
    if (typeof authorization === 'string' && /^Bearer\s+/i.test(authorization)) {
      raw = authorization.replace(/^Bearer\s+/i, '').trim();
    }
    if (!raw) {
      const header = req.headers['x-api-key'];
      raw = Array.isArray(header) ? header[0] ?? '' : header ?? '';
    }
    const auth = store.checkApiKey(raw);
    const auditPath = req.originalUrl.split('?')[0].slice(0, 100);
    if (!auth.meta) {
      if (auth.expired) {
        recordFailedApiAuth(req, res, 'API key has expired.');
        res.status(401).json({ error: 'This API key has expired.' });
        return;
      }
      recordFailedApiAuth(req, res, 'Missing or invalid API key.');
      res.status(401).json({ error: 'Missing or invalid API key. Create a key under Developers.' });
      return;
    }
    const scope = requiredV1Scope(req.method, req.path);
    if (!auth.meta.scopes.includes(scope)) {
      recordAudit(
        res,
        {
          event: 'auth.failed',
          outcome: 'failure',
          targetType: 'api',
          targetName: `${req.method} ${auditPath}`,
          detail: `API key does not have the "${scope}" scope.`,
        },
        'api_key',
      );
      res.status(403).json({ error: `This API key does not have the "${scope}" scope.` });
      return;
    }
    res.locals.apiKey = auth.meta;
    next();
  });

  // Public trigger bodies are unauthenticated and small. Keep a lower cap than studio requests.
  // Keep the raw JSON bytes for webhook HMAC signature checks.
  const publicJson = express.json({
    limit: '512kb',
    verify: (req, _res, buf) => {
      (req as Request & { rawBody?: Buffer }).rawBody = Buffer.from(buf);
    },
  });
  app.use('/api/webhooks', publicJson);
  app.use('/api/forms', publicJson);
  app.use('/api/chat', publicJson);
  app.use(express.json({ limit: '2mb' }));

  /* ------------------------------- Workflows ----------------------------- */
  app.get('/api/workflows', (_req, res) => {
    res.json({ workflows: store.listWorkflows() });
  });

  app.post(
    '/api/workflows',
    wrap((req, res) => {
      const workflow = createWorkflowFromBody(store, bodyOf(req));
      recordWorkflowAudit(res, 'workflow.created', workflow, 'Created workflow.');
      res.status(201).json({ workflow });
    }),
  );

  app.get('/api/workflows/:id', (req, res) => {
    const workflow = store.getWorkflow(param(req, 'id'));
    if (!workflow) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    res.json({ workflow });
  });

  app.put(
    '/api/workflows/:id',
    wrap((req, res) => {
      const existing = store.getWorkflow(param(req, 'id'));
      if (!existing) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }
      const patch = validatePatch(store, bodyOf(req));
      const workflow = store.saveWorkflow(param(req, 'id'), patch);
      if (workflow) recordWorkflowUpdate(res, existing, workflow, patch);
      res.json({ workflow });
    }),
  );

  app.delete('/api/workflows/:id', (req, res) => {
    const existing = store.getWorkflow(param(req, 'id'));
    const deleted = store.deleteWorkflow(param(req, 'id'));
    if (!deleted) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    if (existing) recordWorkflowAudit(res, 'workflow.deleted', existing, 'Deleted workflow.');
    res.json({ ok: true });
  });

  app.post('/api/workflows/:id/duplicate', (req, res) => {
    const original = store.getWorkflow(param(req, 'id'));
    const workflow = store.duplicateWorkflow(param(req, 'id'));
    if (!workflow) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    recordWorkflowAudit(
      res,
      'workflow.duplicated',
      workflow,
      original ? `Duplicated from "${original.name}".` : 'Duplicated workflow.',
    );
    res.status(201).json({ workflow });
  });

  /* --------------------------- Versions & runs --------------------------- */
  app.get('/api/workflows/:id/versions', (req, res) => {
    if (!store.getWorkflow(param(req, 'id'))) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    res.json({ versions: store.listVersions(param(req, 'id')) });
  });

  app.get('/api/workflows/:id/versions/:versionId', (req, res) => {
    if (!store.getWorkflow(param(req, 'id'))) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    const version = store.getVersion(param(req, 'id'), param(req, 'versionId'));
    if (!version) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }
    res.json({ version });
  });

  app.post('/api/workflows/:id/versions/:versionId/restore', (req, res) => {
    if (!store.getWorkflow(param(req, 'id'))) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    const workflow = store.restoreVersion(param(req, 'id'), param(req, 'versionId'));
    if (!workflow) {
      res.status(404).json({ error: 'Version not found.' });
      return;
    }
    recordWorkflowAudit(res, 'workflow.restored', workflow, `Restored version ${param(req, 'versionId')}.`);
    res.json({ workflow });
  });

  app.post(
    '/api/workflows/:id/run',
    wrap(async (req, res) => {
      const workflow = store.getWorkflow(param(req, 'id'));
      if (!workflow) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }
      const body = bodyOf(req);
      if (body.triggerData !== undefined && !isRecord(body.triggerData)) {
        throw new InputError('triggerData must be a JSON object.');
      }
      const startNodeId =
        typeof body.startNodeId === 'string' && body.startNodeId.trim() ? body.startNodeId.trim() : undefined;
      const triggerNodeId =
        typeof body.triggerNodeId === 'string' && body.triggerNodeId.trim()
          ? body.triggerNodeId.trim()
          : undefined;
      const resolvedStart = startNodeId ?? triggerNodeId;
      if (resolvedStart && !workflow.nodes.some((node) => node.id === resolvedStart)) {
        throw new InputError(`Start node "${resolvedStart}" is not in this workflow.`);
      }
      const execution = await runWorkflowWithStore(store, workflow, {
        mode: 'manual',
        triggerData: body.triggerData as Record<string, unknown> | undefined,
        startNodeId: resolvedStart,
      });
      res.json({ execution });
    }),
  );

  app.get('/api/workflows/:id/executions', (req, res) => {
    const workflow = store.getWorkflow(param(req, 'id'));
    if (!workflow) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    const limit = clampLimit(req.query.limit, 25);
    res.json({ executions: store.listExecutions({ workflowId: workflow.id, limit }) });
  });

  app.delete('/api/workflows/:id/executions', (req, res) => {
    if (!store.getWorkflow(param(req, 'id'))) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    store.clearExecutions(param(req, 'id'));
    res.json({ ok: true });
  });

  /* ------------------------------ Retention ------------------------------ */
  app.get('/api/retention', (_req, res) => {
    res.json({ retention: store.getRetention() });
  });

  app.put(
    '/api/retention',
    wrap((req, res) => {
      const result = store.saveRetention(bodyOf(req));
      recordAudit(res, {
        event: 'settings.updated',
        outcome: 'success',
        targetType: 'settings',
        targetName: 'Retention',
        detail: `Updated retention settings; removed ${result.removed} runs.`,
      });
      res.json(result);
    }),
  );

  /* ------------------------------ Audit log ------------------------------ */
  app.get('/api/audit-log', (req, res) => {
    const parsed = parseAuditLogFilters({
      event: req.query.event,
      outcome: req.query.outcome,
      limit: req.query.limit,
    });
    if ('error' in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    res.json({ entries: store.listAuditLog(parsed.filters) });
  });

  /* ----------------------------- Webhook log ----------------------------- */
  app.get('/api/webhook-log', (req, res) => {
    const parsed = parseWebhookLogFilters({
      path: req.query.path,
      outcome: req.query.outcome,
      limit: req.query.limit,
    });
    if ('error' in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    res.json({ entries: store.listWebhookLog(parsed.filters) });
  });

  app.delete('/api/webhook-log', (_req, res) => {
    store.clearWebhookLog();
    res.json({ ok: true });
  });

  app.post(
    '/api/webhook-log/:id/replay',
    wrap(async (req, res) => {
      const original = store.getWebhookLog(param(req, 'id'));
      if (!original) {
        res.status(404).json({ error: 'Webhook log entry not found.' });
        return;
      }
      const token = cleanPath(original.path);
      const method = original.method.toUpperCase();
      const candidates: { workflow: Workflow; node: WorkflowNode; method: string }[] = [];
      for (const workflow of store.listWorkflows()) {
        if (!workflow.active) continue;
        for (const node of workflow.nodes) {
          if (node.type !== 'trigger.webhook' || node.disabled) continue;
          if (cleanPath(node.config.path) !== token) continue;
          candidates.push({
            workflow,
            node,
            method: String(node.config.method ?? 'POST').toUpperCase(),
          });
        }
      }
      if (!token || candidates.length === 0) {
        res.status(404).json({
          error: `No active workflow is listening at /api/webhooks/${token}. Publish a workflow with a Webhook Trigger for this path.`,
        });
        return;
      }
      const match = candidates.find((candidate) => candidate.method === 'ANY' || candidate.method === method);
      if (!match) {
        res.status(405).json({
          error: `This webhook expects ${[...new Set(candidates.map((candidate) => candidate.method))].join(' or ')}, not ${method}.`,
        });
        return;
      }
      const execution = await runWorkflowWithStore(store, match.workflow, {
        mode: 'webhook',
        startNodeId: match.node.id,
        triggerData: {
          body: original.body ?? {},
          query: original.query ?? {},
          headers: original.headers,
          method,
        },
      });
      const ok = execution.status === 'success';
      const entry = store.addWebhookLog({
        id: newWebhookLogId(),
        at: new Date().toISOString(),
        method,
        path: token,
        status: ok ? 200 : 500,
        outcome: ok ? 'accepted' : 'failed',
        workflowId: match.workflow.id,
        workflowName: match.workflow.name,
        nodeId: match.node.id,
        nodeName: match.node.name,
        executionId: execution.id,
        headers: original.headers,
        ...(original.body !== undefined ? { body: original.body } : {}),
        ...(original.query !== undefined ? { query: original.query } : {}),
        replayedFrom: original.id,
      });
      res.json({ entry, execution });
    }),
  );

  /* ------------------------------ Executions ----------------------------- */
  app.get('/api/executions', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const mode = typeof req.query.mode === 'string' ? req.query.mode : undefined;
    const workflowId = typeof req.query.workflowId === 'string' ? req.query.workflowId : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : undefined;
    const executions = store.listExecutions({
      status: status === 'success' || status === 'error' ? status : undefined,
      mode: mode && MODES.includes(mode) ? mode : undefined,
      workflowId,
      q,
      limit: clampLimit(req.query.limit, 50),
    });
    res.json({ executions });
  });

  app.get('/api/executions/:id', (req, res) => {
    const execution = store.getExecution(param(req, 'id'));
    if (!execution) {
      res.status(404).json({ error: 'Execution not found.' });
      return;
    }
    res.json({ execution });
  });

  app.post(
    '/api/executions/:id/retry',
    wrap(async (req, res) => {
      const original = store.getExecution(param(req, 'id'));
      if (!original) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      const workflow = store.getWorkflow(original.workflowId);
      if (!workflow) {
        res.status(404).json({ error: 'The workflow for this run no longer exists.' });
        return;
      }
      const startNodeId =
        original.triggerNodeId && workflow.nodes.some((node) => node.id === original.triggerNodeId)
          ? original.triggerNodeId
          : undefined;
      const mode = original.mode === 'error' ? 'manual' : original.mode;
      const execution = await runWorkflowWithStore(store, workflow, {
        mode,
        triggerData: original.input,
        startNodeId,
      });
      execution.retriedFrom = original.id;
      store.addExecution(execution);
      res.json({ execution });
    }),
  );

  /* ------------------------------ Credentials ---------------------------- */
  app.get('/api/credentials', (_req, res) => {
    res.json({ credentials: store.listCredentials() });
  });

  app.post(
    '/api/credentials',
    wrap((req, res) => {
      const credential = store.addCredential(bodyOf(req));
      recordAudit(res, {
        event: 'connection.created',
        outcome: 'success',
        targetType: 'connection',
        targetId: credential.id,
        targetName: credential.name,
        detail: `Saved ${credential.type} connection.`,
      });
      res.status(201).json({ credential });
    }),
  );

  app.delete('/api/credentials/:id', (req, res) => {
    const existing = store.listCredentials().find((item) => item.id === param(req, 'id'));
    if (!store.deleteCredential(param(req, 'id'))) {
      res.status(404).json({ error: 'Connection not found.' });
      return;
    }
    if (existing) {
      recordAudit(res, {
        event: 'connection.deleted',
        outcome: 'success',
        targetType: 'connection',
        targetId: existing.id,
        targetName: existing.name,
        detail: 'Deleted connection.',
      });
    }
    res.json({ ok: true });
  });

  app.post(
    '/api/credentials/:id/test',
    wrap(async (req, res) => {
      const secret = store.getCredentialSecret(param(req, 'id'));
      if (!secret) {
        res.status(404).json({ error: 'Connection not found.' });
        return;
      }
      if (secret.type === 'http') {
        res.json({ ok: true, message: 'Saved. Headers are attached when a workflow runs.' });
        return;
      }
      const body = bodyOf(req);
      const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined;
      try {
        const result = await completeChat({
          provider: secret.type === 'ai-ollama' ? 'ollama' : 'openai',
          credential: secret.data,
          model,
          temperature: 0,
          messages: [{ role: 'user', content: 'Reply with the single word: ready' }],
        });
        const reply = result.text.trim().slice(0, 80) || 'ready';
        res.json({ ok: true, message: `Connected. Model replied: ${reply}` });
      } catch (error) {
        res.json({ ok: false, message: errorText(error).slice(0, 300) });
      }
    }),
  );

  /* ---------------------------- Model discovery --------------------------- */
  app.post(
    '/api/ai/models',
    wrap(async (req, res) => {
      let input: AiModelsRequest;
      try {
        input = normalizeAiModelsRequest(bodyOf(req));
      } catch (error) {
        res.status(400).json({ error: errorText(error) });
        return;
      }
      const provider = input.provider;
      const label = discoveryProviderLabel(provider);
      let baseInput: string | undefined;
      let apiKey: string | undefined;

      if (provider === 'ollama' || provider === 'openai') {
        if (input.credentialId) {
          const secret = store.getCredentialSecret(input.credentialId);
          if (!secret) {
            res.status(400).json({
              error: 'Connection not found. Pick a saved connection in the node settings, or add one under Connections.',
            });
            return;
          }
          const expected = provider === 'ollama' ? 'ai-ollama' : 'ai-openai';
          if (secret.type !== expected) {
            res.status(400).json({
              error: `Connection "${secret.name}" is not ${provider === 'ollama' ? 'an Ollama' : 'an OpenAI-compatible'} connection.`,
            });
            return;
          }
          baseInput = secret.data.baseUrl;
          if (provider === 'openai') apiKey = secret.data.apiKey;
        }
        if (provider === 'ollama') {
          baseInput = baseInput?.trim() || envText('OLLAMA_URL');
        } else {
          baseInput = baseInput?.trim() || envText('OPENAI_BASE_URL');
          apiKey = apiKey || envText('OPENAI_API_KEY');
          if (!apiKey) {
            res.status(400).json({
              error: 'This OpenAI-compatible provider needs an API key. Add one under Connections, or set OPENAI_API_KEY.',
            });
            return;
          }
        }
      } else {
        baseInput = envText('HORDE_BASE_URL');
        apiKey = envText('HORDE_API_KEY');
      }

      let url: string;
      try {
        url = buildModelsUrl(provider, baseInput);
        assertOutboundUrl(url);
      } catch (error) {
        res.status(400).json({ error: errorText(error) });
        return;
      }

      const headers: Record<string, string> = { Accept: 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      let result;
      try {
        result = await fetchOutboundText(
          (input, init) => fetch(input, init),
          url,
          { method: 'GET', headers },
          {
            timeoutMs: MODEL_DISCOVERY_TIMEOUT_MS,
            timeoutMessage: `${label} model list timed out after 8s. Check the provider and try again.`,
            maxBytes: MAX_MODELS_RESPONSE_BYTES,
          },
        );
      } catch (error) {
        if (error instanceof OutboundError) {
          if (error.kind === 'timeout') {
            res.status(502).json({ error: error.message });
            return;
          }
          if (error.kind === 'network' && /^Blocked outbound request/.test(error.message)) {
            res.status(400).json({ error: error.message });
            return;
          }
          if (error.kind === 'too_large') {
            res.status(502).json({ error: 'The provider returned a model list that is too large.' });
            return;
          }
          if (error.kind === 'redirect') {
            res.status(502).json({ error: 'The provider redirected the model list request. Check the base URL.' });
            return;
          }
        }
        res.status(502).json({
          error:
            provider === 'ollama'
              ? `Cannot reach Ollama at ${redactUrl(url)}. Check that Ollama is running and the base URL is right.`
              : `Cannot reach ${label} at ${redactUrl(url)}. Check the base URL and your network.`,
        });
        return;
      }

      if (!result.ok) {
        let message: string;
        if (result.status === 401 || result.status === 403) {
          message =
            provider === 'ollama'
              ? 'Ollama rejected the request. Check the connection.'
              : 'The provider rejected the API key. Check the connection under Connections.';
        } else if (result.status === 404) {
          message = `No model list was found at ${redactUrl(url)}. Check the base URL.`;
        } else if (result.status === 429) {
          message = 'The provider is rate-limiting requests. Wait a moment and try again.';
        } else {
          message = `The provider returned HTTP ${result.status} while listing models.`;
        }
        res.status(502).json({ error: message });
        return;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(result.text);
      } catch {
        res.status(502).json({ error: 'The provider returned an unexpected response while listing models.' });
        return;
      }
      const response: AiModelsResponse = {
        models: parseModelList(provider, payload),
        provider,
        source: provider,
      };
      res.json(response);
    }),
  );

  /* ------------------------------ Variables ------------------------------ */
  app.get('/api/variables', (_req, res) => {
    res.json({ variables: store.listVariables() });
  });

  app.post(
    '/api/variables',
    wrap((req, res) => {
      const variable = store.saveVariable(bodyOf(req));
      recordAudit(res, {
        event: 'variable.created',
        outcome: 'success',
        targetType: 'variable',
        targetId: variable.id,
        targetName: variable.name,
        detail: 'Created variable.',
      });
      res.status(201).json({ variable });
    }),
  );

  app.put(
    '/api/variables/:id',
    wrap((req, res) => {
      const existing = store.listVariables().find((item) => item.id === param(req, 'id'));
      const variable = store.updateVariable(param(req, 'id'), bodyOf(req));
      if (!variable) {
        res.status(404).json({ error: 'Variable not found.' });
        return;
      }
      recordAudit(res, {
        event: 'variable.updated',
        outcome: 'success',
        targetType: 'variable',
        targetId: variable.id,
        targetName: variable.name,
        detail:
          existing && existing.name !== variable.name
            ? `Renamed variable from "${existing.name}".`
            : 'Updated variable.',
      });
      res.json({ variable });
    }),
  );

  app.delete('/api/variables/:id', (req, res) => {
    const existing = store.listVariables().find((item) => item.id === param(req, 'id'));
    if (!store.deleteVariable(param(req, 'id'))) {
      res.status(404).json({ error: 'Variable not found.' });
      return;
    }
    if (existing) {
      recordAudit(res, {
        event: 'variable.deleted',
        outcome: 'success',
        targetType: 'variable',
        targetId: existing.id,
        targetName: existing.name,
        detail: 'Deleted variable.',
      });
    }
    res.json({ ok: true });
  });

  /* ------------------------------- API keys ------------------------------ */
  app.get('/api/api-keys', (_req, res) => {
    res.json({ keys: store.listApiKeys() });
  });

  app.post(
    '/api/api-keys',
    wrap((req, res) => {
      const created = store.createApiKey(bodyOf(req));
      const meta = created.meta;
      recordAudit(res, {
        event: 'apikey.created',
        outcome: 'success',
        targetType: 'apikey',
        targetId: meta.id,
        targetName: meta.name,
        detail: `Created API key with scopes: ${meta.scopes.join(', ')}; ${meta.expiresAt ? `expires ${meta.expiresAt}.` : 'never expires.'}`,
      });
      res.status(201).json(created);
    }),
  );

  app.delete('/api/api-keys/:id', (req, res) => {
    const existing = store.listApiKeys().find((item) => item.id === param(req, 'id'));
    if (!store.deleteApiKey(param(req, 'id'))) {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    if (existing) {
      recordAudit(res, {
        event: 'apikey.revoked',
        outcome: 'success',
        targetType: 'apikey',
        targetId: existing.id,
        targetName: existing.name,
        detail: 'Revoked API key.',
      });
    }
    res.json({ ok: true });
  });

  /* -------------------------------- Webhooks ----------------------------- */
  app.use('/api/webhooks', async (req, res) => {
    if (req.method === 'OPTIONS') {
      let token = cleanPath(req.path);
      try {
        token = decodeURIComponent(token);
      } catch {
        token = '';
      }
      // Browser callers need the custom auth and signature header names configured on this webhook.
      allowCors(res, webhookCorsHeaders(store, token));
      res.status(204).end();
      return;
    }
    allowCors(res);
    const method = req.method.toUpperCase();
    let token = cleanPath(req.path);
    let logged = false;
    let matchedWorkflow: { id: string; name: string } | undefined;
    let matchedNode: { id: string; name: string } | undefined;
    let sensitiveHeaders: string[] = [];
    const logAttempt = (status: number, outcome: WebhookOutcome, extra: Partial<WebhookLogEntry> = {}) => {
      if (logged) return;
      logged = true;
      try {
        store.addWebhookLog({
          id: newWebhookLogId(),
          at: new Date().toISOString(),
          method,
          path: token,
          status,
          outcome,
          workflowId: extra.workflowId ?? matchedWorkflow?.id,
          workflowName: extra.workflowName ?? matchedWorkflow?.name,
          nodeId: extra.nodeId ?? matchedNode?.id,
          nodeName: extra.nodeName ?? matchedNode?.name,
          executionId: extra.executionId,
          headers: sanitizeWebhookHeaders(req.headers as Record<string, unknown>, sensitiveHeaders),
          ...(req.body === undefined ? {} : { body: sanitizeWebhookBody(req.body) }),
          query: sanitizeWebhookQuery(req.query as Record<string, unknown>),
          ...(extra.replayedFrom ? { replayedFrom: extra.replayedFrom } : {}),
        });
      } catch {
        // Logging must never change the webhook response.
      }
    };
    try {
      token = decodeURIComponent(token);
    } catch {
      logAttempt(400, 'invalid');
      res.status(400).json({ error: 'Webhook path is not valid URL encoding.' });
      return;
    }
    if (!token) {
      logAttempt(400, 'invalid');
      res.status(400).json({ error: 'Add a webhook path, for example /api/webhooks/my-flow.' });
      return;
    }

    const candidates: {
      workflowId: string;
      workflowName: string;
      nodeId: string;
      nodeName: string;
      method: string;
      auth: string;
      authHeader: string;
      authToken: string;
      basicUsername: string;
      basicPassword: string;
      hmacSecret: string;
      hmacHeader: string;
      expiresAt: unknown;
      revoked: unknown;
      maxSubmissions: unknown;
    }[] = [];
    for (const workflow of store.listWorkflows()) {
      if (!workflow.active) continue;
      for (const node of workflow.nodes) {
        if (node.type !== 'trigger.webhook' || node.disabled) continue;
        if (cleanPath(node.config.path) !== token) continue;
        candidates.push({
          workflowId: workflow.id,
          workflowName: workflow.name,
          nodeId: node.id,
          nodeName: node.name,
          method: String(node.config.method ?? 'POST').toUpperCase(),
          auth: String(node.config.auth ?? 'none'),
          authHeader: String(node.config.authHeader ?? 'X-Webhook-Token'),
          authToken: String(node.config.authToken ?? ''),
          basicUsername: String(node.config.basicUsername ?? ''),
          basicPassword: String(node.config.basicPassword ?? ''),
          hmacSecret: String(node.config.hmacSecret ?? ''),
          hmacHeader: String(node.config.hmacHeader ?? DEFAULT_HMAC_HEADER),
          expiresAt: node.config.expiresAt,
          revoked: node.config.revoked,
          maxSubmissions: node.config.maxSubmissions,
        });
      }
    }
    if (candidates.length === 0) {
      logAttempt(404, 'not_found');
      res.status(404).json({
        error: `No active workflow is listening at /api/webhooks/${token}. Publish a workflow with a Webhook Trigger for this path.`,
      });
      return;
    }
    const match = candidates.find((candidate) => candidate.method === 'ANY' || candidate.method === method);
    const expiryCandidate = match ?? candidates[0];
    matchedWorkflow = { id: expiryCandidate.workflowId, name: expiryCandidate.workflowName };
    matchedNode = { id: expiryCandidate.nodeId, name: expiryCandidate.nodeName };
    const hmacHeaderName = normalizeHmacHeaderName((match ?? expiryCandidate).hmacHeader);
    sensitiveHeaders = (match ?? expiryCandidate).authHeader
      ? [(match ?? expiryCandidate).authHeader, hmacHeaderName]
      : [hmacHeaderName];
    const expiryGate = evaluatePublicLimit({
      config: { expiresAt: expiryCandidate.expiresAt, revoked: expiryCandidate.revoked },
      now: Date.now(),
      used: 0,
    });
    if (!expiryGate.allowed) {
      logAttempt(expiryGate.status, expiryGate.error === PUBLIC_LIMIT_ERRORS.revoked ? 'revoked' : 'expired');
      res.status(expiryGate.status).json({ error: expiryGate.error });
      return;
    }
    if (!match) {
      logAttempt(405, 'method_not_allowed');
      res.status(405).json({
        error: `This webhook expects ${candidates.map((c) => c.method).join(' or ')}, not ${method}.`,
      });
      return;
    }
    if (match.auth === 'header') {
      const headerName = (match.authHeader || 'X-Webhook-Token').toLowerCase();
      const raw = req.headers[headerName];
      const supplied = Array.isArray(raw) ? raw[0] ?? '' : raw ?? '';
      if (!match.authToken || !safeEqual(supplied, match.authToken)) {
        logAttempt(401, 'auth_failed');
        res.status(401).json({
          error: match.authToken
            ? `Webhook auth failed. Send the shared secret in the ${match.authHeader || 'X-Webhook-Token'} header.`
            : 'This webhook requires a secret token, but none is configured in the workflow.',
        });
        return;
      }
    } else if (match.auth === 'basic') {
      if (!match.basicUsername || !match.basicPassword) {
        logAttempt(401, 'auth_failed');
        res.status(401).json({
          error: 'This webhook requires Basic auth, but no username and password are configured in the workflow.',
        });
        return;
      }
      const rawAuthorization = req.headers.authorization;
      const supplied = Array.isArray(rawAuthorization) ? rawAuthorization[0] ?? '' : rawAuthorization ?? '';
      const verified = await verifyBasicAuth({
        username: match.basicUsername,
        password: match.basicPassword,
        headerValue: supplied,
      });
      if (!verified.ok) {
        logAttempt(401, 'auth_failed');
        res.setHeader('WWW-Authenticate', 'Basic realm="Terressamation webhook"');
        res.status(401).json({ error: 'Webhook authentication failed.' });
        return;
      }
    } else if (match.auth === 'hmac') {
      if (!match.hmacSecret) {
        logAttempt(401, 'auth_failed');
        res.status(401).json({
          error: 'This webhook requires an HMAC signature, but no secret is configured in the workflow.',
        });
        return;
      }
      const signatureHeader = normalizeHmacHeaderName(match.hmacHeader).toLowerCase();
      const rawSignature = req.headers[signatureHeader];
      const supplied = Array.isArray(rawSignature) ? rawSignature[0] ?? '' : rawSignature ?? '';
      const rawBody = (req as Request & { rawBody?: Buffer }).rawBody ?? Buffer.alloc(0);
      const verified = await verifyHmacSignature({
        secret: match.hmacSecret,
        rawBody,
        headerValue: supplied,
      });
      if (!verified.ok) {
        logAttempt(401, 'auth_failed');
        res.status(401).json({ error: 'Webhook signature verification failed.' });
        return;
      }
    }

    const publicKey = publicLimitKey(match.workflowId, match.nodeId);
    const limitGate = evaluatePublicLimit({
      config: { maxSubmissions: match.maxSubmissions },
      now: Date.now(),
      used: store.getPublicSubmissionCount(publicKey),
    });
    if (!limitGate.allowed) {
      logAttempt(limitGate.status, 'limit_reached');
      res.status(limitGate.status).json({ error: limitGate.error });
      return;
    }
    if (
      limitGate.maxSubmissions !== null &&
      !store.consumePublicSubmission(publicKey, limitGate.maxSubmissions)
    ) {
      logAttempt(429, 'limit_reached');
      res.status(429).json({ error: PUBLIC_LIMIT_ERRORS.limitReached });
      return;
    }
    void (async () => {
      try {
        const workflow = store.getWorkflow(match.workflowId);
        if (!workflow) {
          logAttempt(404, 'not_found');
          res.status(404).json({ error: 'Workflow not found.' });
          return;
        }
        const execution = await runWorkflowWithStore(store, workflow, {
          mode: 'webhook',
          startNodeId: match.nodeId,
          triggerData: {
            body: req.body ?? {},
            query: redactHeaders({ ...(req.query as Record<string, unknown>) }),
            headers: redactHeaders({ ...req.headers }, [match.authHeader, hmacHeaderName]),
            method,
          },
        });
        if (execution.response) {
          logAttempt(execution.response.status, execution.status === 'success' ? 'accepted' : 'failed', {
            executionId: execution.id,
          });
          applyResponseHeaders(res, execution.response.headers);
          res.status(execution.response.status).json(execution.response.body);
          return;
        }
        if (execution.status !== 'success') {
          // Keep the full error in the run record for the studio; anonymous callers get a generic message.
          logAttempt(500, 'failed', { executionId: execution.id });
          res.status(500).json({
            ok: false,
            executionId: execution.id,
            workflow: execution.workflowName,
            durationMs: execution.durationMs,
            error: 'The webhook workflow failed.',
          });
          return;
        }
        logAttempt(200, 'accepted', { executionId: execution.id });
        res.status(200).json({
          ok: true,
          executionId: execution.id,
          workflow: execution.workflowName,
          durationMs: execution.durationMs,
          output: execution.output,
        });
      } catch (error) {
        const message = errorText(error);
        logError('webhook run failed', {
          requestId: responseRequestId(res),
          method: req.method,
          path: logPathOf(req, res),
          error: message,
        });
        logAttempt(res.headersSent ? res.statusCode : 500, 'failed');
        if (!res.headersSent) res.status(500).json({ ok: false, error: 'The webhook workflow failed.' });
      }
    })();
  });

  /* --------------------- Public forms and chat preflight ----------------- */
  app.use(['/api/forms', '/api/chat'], (req, res, next) => {
    if (req.method !== 'OPTIONS') {
      next();
      return;
    }
    allowCors(res);
    res.status(204).end();
  });

  /* ------------------------------ Public forms --------------------------- */
  app.get('/api/forms/:path', (req, res) => {
    allowCors(res);
    const found = findActiveTrigger(store, 'trigger.form', cleanPath(param(req, 'path')));
    if (!found) {
      res.status(404).json({ error: 'This form is not open. Check the link or ask the owner to publish the workflow.' });
      return;
    }
    const publicKey = publicLimitKey(found.workflow.id, found.node.id);
    const gate = evaluatePublicLimit({
      config: found.node.config,
      now: Date.now(),
      used: store.getPublicSubmissionCount(publicKey),
    });
    if (!gate.allowed) {
      res.status(gate.status).json({ error: gate.error });
      return;
    }
    res.json({ form: { ...formSchemaFor(found.node), workflowName: found.workflow.name } });
  });

  app.post(
    '/api/forms/:path',
    wrap(async (req, res) => {
      allowCors(res);
      const found = findActiveTrigger(store, 'trigger.form', cleanPath(param(req, 'path')));
      if (!found) {
        res.status(404).json({ ok: false, error: 'This form is not open. Check the link or ask the owner to publish the workflow.' });
        return;
      }
      const publicKey = publicLimitKey(found.workflow.id, found.node.id);
      const gate = evaluatePublicLimit({
        config: found.node.config,
        now: Date.now(),
        used: store.getPublicSubmissionCount(publicKey),
      });
      if (!gate.allowed) {
        res.status(gate.status).json({ ok: false, error: gate.error });
        return;
      }
      const schema = formSchemaFor(found.node);
      const raw = bodyOf(req);
      const submission = validateSubmission(schema.fields, raw);
      if (
        gate.maxSubmissions !== null &&
        !store.consumePublicSubmission(publicKey, gate.maxSubmissions)
      ) {
        res.status(429).json({ ok: false, error: PUBLIC_LIMIT_ERRORS.limitReached });
        return;
      }
      const execution = await runWorkflowWithStore(store, found.workflow, {
        mode: 'form',
        startNodeId: found.node.id,
        triggerData: {
          body: submission,
          query: redactHeaders({ ...(req.query as Record<string, unknown>) }),
          headers: {},
          method: 'POST',
        },
      });
      if (execution.status === 'error') {
        // Full error stays in the studio run record; public callers only see a generic message.
        res.status(500).json({ ok: false, error: 'The form could not be processed.', executionId: execution.id });
        return;
      }
      if (execution.response) {
        applyResponseHeaders(res, execution.response.headers);
        const body = execution.response.body;
        if (isRecord(body)) {
          res.status(execution.response.status).json({ ok: true, executionId: execution.id, ...body });
        } else {
          res.status(execution.response.status).json({ ok: true, executionId: execution.id, message: typeof body === 'string' ? body : '', data: body });
        }
        return;
      }
      res.status(200).json({ ok: true, executionId: execution.id, message: schema.successMessage });
    }),
  );

  /* ------------------------------ Public chat ----------------------------- */
  app.get('/api/chat/:path', (req, res) => {
    allowCors(res);
    const found = findActiveTrigger(store, 'trigger.chat', cleanPath(param(req, 'path')));
    if (!found) {
      res.status(404).json({ error: 'This chat is not open. Check the link or ask the owner to publish the workflow.' });
      return;
    }
    const publicKey = publicLimitKey(found.workflow.id, found.node.id);
    const gate = evaluatePublicLimit({
      config: found.node.config,
      now: Date.now(),
      used: store.getPublicSubmissionCount(publicKey),
    });
    if (!gate.allowed) {
      res.status(gate.status).json({ error: gate.error });
      return;
    }
    const c = found.node.config;
    res.json({
      chat: {
        path: cleanPath(c.path),
        title: String(c.title ?? 'Chat').slice(0, 120) || 'Chat',
        greeting: String(c.greeting ?? '').slice(0, 600),
        placeholder: String(c.placeholder ?? 'Type a message…').slice(0, 120),
        workflowName: found.workflow.name,
      },
    });
  });

  app.post(
    '/api/chat/:path',
    wrap(async (req, res) => {
      allowCors(res);
      const found = findActiveTrigger(store, 'trigger.chat', cleanPath(param(req, 'path')));
      if (!found) {
        res.status(404).json({ error: 'This chat is not open. Check the link or ask the owner to publish the workflow.' });
        return;
      }
      const publicKey = publicLimitKey(found.workflow.id, found.node.id);
      const gate = evaluatePublicLimit({
        config: found.node.config,
        now: Date.now(),
        used: store.getPublicSubmissionCount(publicKey),
      });
      if (!gate.allowed) {
        res.status(gate.status).json({ error: gate.error });
        return;
      }
      const body = bodyOf(req);
      const message = typeof body.message === 'string' ? body.message.trim() : '';
      if (!message) throw new InputError('Write a message first.');
      if (message.length > 4000) throw new InputError('Messages must be 4,000 characters or fewer.');
      if (
        gate.maxSubmissions !== null &&
        !store.consumePublicSubmission(publicKey, gate.maxSubmissions)
      ) {
        res.status(429).json({ error: PUBLIC_LIMIT_ERRORS.limitReached });
        return;
      }
      const sessionId = typeof body.sessionId === 'string' && body.sessionId.trim() ? body.sessionId.trim().slice(0, 80) : newId('chat');
      const history = Array.isArray(body.history)
        ? body.history
            .filter((entry): entry is Record<string, unknown> => isRecord(entry))
            .slice(-20)
            .map((entry) => ({
              role: entry.role === 'assistant' ? 'assistant' : 'user',
              content: String(entry.content ?? '').slice(0, 2000),
            }))
        : [];
      const execution = await runWorkflowWithStore(store, found.workflow, {
        mode: 'chat',
        startNodeId: found.node.id,
        triggerData: { message, sessionId, history },
      });
      if (execution.status === 'error') {
        // Full error stays in the studio run record; public callers only see a generic message.
        res.status(500).json({ ok: false, error: 'The chat workflow failed.', executionId: execution.id });
        return;
      }
      res.json({ ok: true, reply: replyFromExecution(execution), sessionId, executionId: execution.id });
    }),
  );

  /* ------------------------------ Public API v1 -------------------------- */
  app.get('/api/v1', (_req, res) => {
    res.json({
      name: 'Terressamation API',
      version: 'v1',
      endpoints: [
        'GET /api/v1/workflows',
        'POST /api/v1/workflows',
        'GET /api/v1/workflows/:id',
        'PUT /api/v1/workflows/:id',
        'DELETE /api/v1/workflows/:id',
        'POST /api/v1/workflows/:id/activate',
        'POST /api/v1/workflows/:id/deactivate',
        'POST /api/v1/workflows/:id/run',
        'GET /api/v1/executions',
        'GET /api/v1/executions/:id',
        'POST /api/v1/executions/:id/retry',
        'GET /api/v1/templates',
        'GET /api/v1/nodes',
      ],
    });
  });

  app.get('/api/v1/workflows', (_req, res) => {
    res.json({ workflows: store.listWorkflows() });
  });

  app.post(
    '/api/v1/workflows',
    wrap((req, res) => {
      const workflow = createWorkflowFromBody(store, bodyOf(req));
      recordWorkflowAudit(res, 'workflow.created', workflow, 'Created workflow via API.');
      res.status(201).json({ workflow });
    }),
  );

  app.get('/api/v1/workflows/:id', (req, res) => {
    const workflow = store.getWorkflow(param(req, 'id'));
    if (!workflow) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    res.json({ workflow });
  });

  app.put(
    '/api/v1/workflows/:id',
    wrap((req, res) => {
      const existing = store.getWorkflow(param(req, 'id'));
      if (!existing) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }
      const patch = validatePatch(store, bodyOf(req));
      const workflow = store.saveWorkflow(param(req, 'id'), patch);
      if (workflow) recordWorkflowUpdate(res, existing, workflow, patch);
      res.json({ workflow });
    }),
  );

  app.delete('/api/v1/workflows/:id', (req, res) => {
    const existing = store.getWorkflow(param(req, 'id'));
    if (!store.deleteWorkflow(param(req, 'id'))) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    if (existing) recordWorkflowAudit(res, 'workflow.deleted', existing, 'Deleted workflow via API.');
    res.json({ ok: true });
  });

  app.post('/api/v1/workflows/:id/activate', (req, res) => {
    const existing = store.getWorkflow(param(req, 'id'));
    const workflow = store.saveWorkflow(param(req, 'id'), { active: true });
    if (!workflow) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    if (existing) recordWorkflowUpdate(res, existing, workflow, { active: true });
    res.json({ workflow });
  });

  app.post('/api/v1/workflows/:id/deactivate', (req, res) => {
    const existing = store.getWorkflow(param(req, 'id'));
    const workflow = store.saveWorkflow(param(req, 'id'), { active: false });
    if (!workflow) {
      res.status(404).json({ error: 'Workflow not found.' });
      return;
    }
    if (existing) recordWorkflowUpdate(res, existing, workflow, { active: false });
    res.json({ workflow });
  });

  app.post(
    '/api/v1/workflows/:id/run',
    wrap(async (req, res) => {
      const workflow = store.getWorkflow(param(req, 'id'));
      if (!workflow) {
        res.status(404).json({ error: 'Workflow not found.' });
        return;
      }
      const body = bodyOf(req);
      if (body.triggerData !== undefined && !isRecord(body.triggerData)) {
        throw new InputError('triggerData must be a JSON object.');
      }
      const execution = await runWorkflowWithStore(store, workflow, {
        mode: 'manual',
        allowPinnedData: false,
        triggerData: body.triggerData as Record<string, unknown> | undefined,
      });
      res.json({ execution });
    }),
  );

  app.get('/api/v1/executions', (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const mode = typeof req.query.mode === 'string' ? req.query.mode : undefined;
    const workflowId = typeof req.query.workflowId === 'string' ? req.query.workflowId : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 200) : undefined;
    res.json({
      executions: store.listExecutions({
        status: status === 'success' || status === 'error' ? status : undefined,
        mode: mode && MODES.includes(mode) ? mode : undefined,
        workflowId,
        q,
        limit: clampLimit(req.query.limit, 50),
      }),
    });
  });

  app.get('/api/v1/executions/:id', (req, res) => {
    const execution = store.getExecution(param(req, 'id'));
    if (!execution) {
      res.status(404).json({ error: 'Execution not found.' });
      return;
    }
    res.json({ execution });
  });

  app.post(
    '/api/v1/executions/:id/retry',
    wrap(async (req, res) => {
      const original = store.getExecution(param(req, 'id'));
      if (!original) {
        res.status(404).json({ error: 'Execution not found.' });
        return;
      }
      const workflow = store.getWorkflow(original.workflowId);
      if (!workflow) {
        res.status(404).json({ error: 'The workflow for this run no longer exists.' });
        return;
      }
      const startNodeId =
        original.triggerNodeId && workflow.nodes.some((node) => node.id === original.triggerNodeId)
          ? original.triggerNodeId
          : undefined;
      const execution = await runWorkflowWithStore(store, workflow, {
        mode: original.mode === 'error' ? 'manual' : original.mode,
        allowPinnedData: false,
        triggerData: original.input,
        startNodeId,
      });
      execution.retriedFrom = original.id;
      store.addExecution(execution);
      res.json({ execution });
    }),
  );

  app.get('/api/v1/templates', (_req, res) => {
    res.json({ templates: TEMPLATES });
  });

  app.get('/api/v1/nodes', (_req, res) => {
    res.json({ nodes: NODE_TYPES });
  });

  /* ------------------------------- Folders ------------------------------- */
  app.get('/api/folders', (_req, res) => {
    res.json({ folders: store.listFolders() });
  });

  app.post(
    '/api/folders',
    wrap((req, res) => {
      res.status(201).json({ folder: store.createFolder(bodyOf(req)) });
    }),
  );

  app.patch(
    '/api/folders/:id',
    wrap((req, res) => {
      const folder = store.renameFolder(param(req, 'id'), bodyOf(req));
      if (!folder) {
        res.status(404).json({ error: 'Folder not found.' });
        return;
      }
      res.json({ folder });
    }),
  );

  app.delete('/api/folders/:id', (req, res) => {
    if (!store.deleteFolder(param(req, 'id'))) {
      res.status(404).json({ error: 'Folder not found.' });
      return;
    }
    res.json({ ok: true });
  });

  /* ---------------------------- Custom API nodes -------------------------- */
  app.get('/api/custom-nodes', (_req, res) => {
    res.json({ nodes: store.listCustomNodes() });
  });

  app.post(
    '/api/custom-nodes',
    wrap((req, res) => {
      res.status(201).json({ node: store.createCustomNode(bodyOf(req)) });
    }),
  );

  app.put(
    '/api/custom-nodes/:id',
    wrap((req, res) => {
      const node = store.updateCustomNode(param(req, 'id'), bodyOf(req));
      if (!node) {
        res.status(404).json({ error: 'Custom node not found.' });
        return;
      }
      res.json({ node });
    }),
  );

  app.delete('/api/custom-nodes/:id', (req, res) => {
    if (!store.deleteCustomNode(param(req, 'id'))) {
      res.status(404).json({ error: 'Custom node not found.' });
      return;
    }
    res.json({ ok: true });
  });

  /* ------------------------- Unknown API + static SPA -------------------- */
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  const staticDir = options.staticDir ? path.resolve(options.staticDir) : null;
  const indexHtml = staticDir ? path.join(staticDir, 'index.html') : null;
  if (staticDir && indexHtml && fs.existsSync(indexHtml)) {
    // Express static ignores dotfiles by default, so serve the security contact explicitly.
    const securityTxt = path.join(staticDir, '.well-known', 'security.txt');
    if (fs.existsSync(securityTxt)) {
      const securityTxtBody = fs.readFileSync(securityTxt);
      app.get('/.well-known/security.txt', (_req, res) => {
        res.type('text/plain').send(securityTxtBody);
      });
    }
    app.use(express.static(staticDir));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api') && isSpaShellPath(req.path)) {
        res.sendFile(indexHtml);
        return;
      }
      next();
    });
  }

  app.use((_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof InputError) {
      res.status(400).json({ error: err.message });
      return;
    }
    const candidate = err as { status?: number; statusCode?: number; type?: string; message?: string } | null;
    const status = Number(candidate?.status ?? candidate?.statusCode ?? 500);
    if (candidate?.type === 'entity.parse.failed' || (status === 400 && candidate instanceof SyntaxError)) {
      res.status(400).json({ error: 'Invalid JSON body.' });
      return;
    }
    if (status === 413) {
      const publicTrigger =
        req.path.startsWith('/api/webhooks') || req.path.startsWith('/api/forms') || req.path.startsWith('/api/chat');
      res.status(413).json({
        error: publicTrigger
          ? 'Request body is too large (512 KB max for public triggers).'
          : 'Request body is too large (2 MB max).',
      });
      return;
    }
    if (status >= 400 && status < 500) {
      res.status(status).json({ error: candidate?.message || 'Request failed.' });
      return;
    }
    logError('request failed', {
      requestId: responseRequestId(res),
      method: req.method,
      path: logPathOf(req, res),
      status: 500,
      error: candidate?.message || 'Internal server error',
    });
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
