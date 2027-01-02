import { createHash, createHmac, randomUUID } from 'node:crypto';
import type {
  AIProvider,
  ChatMessage,
  Condition,
  CredentialData,
  Execution,
  ExecutionMode,
  ExecutionResponse,
  Item,
  ItemsByHandle,
  NodeTypeDef,
  RunOptions,
  StepRun,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
} from '../shared/types';
import { getNodeOutputs, getNodeType, newId } from '../shared/catalog';
import { htmlToMarkdown, markdownToHtml } from '../shared/markdown';
import { buildXml, parseXml } from '../shared/xml';
import { extractHtmlLinks, extractHtmlTitle, htmlToText } from '../shared/html';
import { completeChat, parseJsonLoose } from './ai';
import { executeIntegration } from './integrations';
import { executeCustomNode } from './custom-nodes';
import { fetchOutboundText, OutboundError, redactUrl, type OutboundFetchResult } from './outbound';
import { normalizePinnedData } from '../shared/pin-data';
import { formatDateTimeTokens } from '../shared/locale';
import { isValidTimeZone } from '../shared/schedule';
import { decodeBase64, decodeBase64Json, encodeBase64, encodeBase64Json } from '../shared/encoding';
import { parseJwtJson, signJwt, verifyJwt } from '../shared/jwt';
import { buildUrl, parseUrlParts } from '../shared/url-tools';
import { transformText } from '../shared/text-tools';
import { regexExtractAll, regexMatch, regexReplace, regexTest } from '../shared/regex-tools';
import { computeNumbers } from '../shared/number-tools';
import { applyListOperation } from '../shared/list-tools';
import { htmlTableToItems } from '../shared/html-table';
import { itemsToText, textToItems } from '../shared/text-table';
import { listDataFiles, readDataFile, writeDataFile } from './file-node';
import { gunzipText, gzipText } from '../shared/compress';
import { parseFeed } from '../shared/feed';
import { maskItemFields, maskText } from '../shared/mask-data';
import { parseJsonSchema, prepareJsonSchemaValue, validateJsonSchema } from '../shared/json-schema-check';
import { diffText } from '../shared/text-diff';
import { buildYaml, parseYaml } from '../shared/yaml';
import { parseJsonLines, stringifyJsonLines } from '../shared/jsonl';
import { convertUnit, scaleRecipe } from '../shared/everyday-units';
import { computePrice, tallyValues } from '../shared/everyday-money';
import { cleanText, extractDetails, textStats } from '../shared/everyday-text';
import { convertTimeZone, dateDifference } from '../shared/everyday-dates';
import { pickItems } from '../shared/everyday-random';
import {
  createExpressionContext,
  isPlainObject,
  resolveText,
  resolveValue,
  stringifyValue,
  type ExpressionContext,
} from './expression';

interface NormalizedEdge {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}

export interface NamedNodeOutput {
  json: Record<string, unknown>;
  all: Record<string, unknown>[];
}

export interface RunState {
  workflow: Workflow;
  node: WorkflowNode;
  def: NodeTypeDef | undefined;
  config: Record<string, unknown>;
  inputItems: Item[];
  inputByHandle: Record<string, Item[]>;
  options: RunOptions;
  namedOutputs: Record<string, NamedNodeOutput>;
  executionMeta: { id: string; mode: ExecutionMode; response?: ExecutionResponse };
  runDate: Date;
  logs: string[];
  fetchImpl: typeof fetch;
  /** Absolute timestamp (ms) when this run must stop, if a workflow timeout is set. */
  deadlineAt?: number;
  /** Configured workflow timeout in milliseconds. */
  timeoutMs?: number;
}

const DEFAULT_FIRST_INPUT = { id: 'main', label: 'Input' };
const DEFAULT_OUTPUT = { id: 'main', label: 'Output' };
const REJECT_HANDLES = new Set(['false', 'discarded', 'fallback']);
const AI_PROVIDERS: AIProvider[] = ['demo', 'ollama', 'openai', 'horde'];

function errorToMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err ?? 'Unknown error');
}

function clipText(text: string, max = 220): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function lowerFirst(text: string): string {
  if (text.length > 1 && text[1] === text[1].toUpperCase()) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function typeName(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function sleepReal(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class WorkflowTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super(formatWorkflowTimeoutMessage(timeoutMs));
    this.name = 'WorkflowTimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

function formatWorkflowTimeoutMessage(timeoutMs: number): string {
  const seconds = Math.max(0, timeoutMs) / 1000;
  const label = Number.isInteger(seconds) ? String(seconds) : String(Number(seconds.toFixed(3)));
  return `Workflow timed out after ${label} seconds.`;
}

function workflowTimeoutLimit(workflow: Workflow): number | undefined {
  const raw = workflow.settings?.timeoutMs;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return undefined;
  return Math.max(1, Math.floor(raw));
}

function outboundTimeoutFor(
  state: RunState,
  requestedMs: number,
  requestedMessage: string,
): { timeoutMs: number; timeoutMessage: string } {
  if (state.deadlineAt === undefined) return { timeoutMs: requestedMs, timeoutMessage: requestedMessage };
  const remaining = state.deadlineAt - Date.now();
  if (remaining <= 0) throw new WorkflowTimeoutError(state.timeoutMs ?? 0);
  if (remaining < requestedMs) {
    return {
      timeoutMs: Math.max(1, remaining),
      timeoutMessage: formatWorkflowTimeoutMessage(state.timeoutMs ?? 0),
    };
  }
  return { timeoutMs: requestedMs, timeoutMessage: requestedMessage };
}

function rethrowIfWorkflowTimedOut(state: RunState): void {
  if (state.deadlineAt !== undefined && Date.now() >= state.deadlineAt) {
    throw new WorkflowTimeoutError(state.timeoutMs ?? 0);
  }
}

/* --------------------------- Config helpers --------------------------- */

function configValue(state: RunState, key: string): unknown {
  if (state.config && state.config[key] !== undefined) return state.config[key];
  return state.def?.defaults[key];
}

function cfgString(state: RunState, key: string, fallback = ''): string {
  const value = configValue(state, key);
  if (value === undefined || value === null) return fallback;
  return typeof value === 'string' ? value : stringifyValue(value);
}

function cfgNumber(state: RunState, key: string, fallback: number): number {
  const value = configValue(state, key);
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function cfgBool(state: RunState, key: string, fallback: boolean): boolean {
  const value = configValue(state, key);
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  if (value === 'false' || value === 0 || value === '0') return false;
  if (value === 'true' || value === 1 || value === '1') return true;
  return Boolean(value);
}

function parseJsonValue(raw: unknown, label: string): unknown {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'string') return raw;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch (err) {
    throw new Error(`${label} is not valid JSON: ${errorToMessage(err)}`);
  }
}

function normalizeKv(raw: unknown): { name: string; value: unknown }[] {
  let source = raw;
  if (typeof source === 'string') {
    if (!source.trim()) return [];
    try {
      source = JSON.parse(source);
    } catch {
      return [];
    }
  }
  if (Array.isArray(source)) {
    return source.filter(isPlainObject).map((entry) => ({
      name: String(entry.name ?? entry.key ?? ''),
      value: entry.value ?? '',
    }));
  }
  if (isPlainObject(source)) {
    return Object.entries(source).map(([name, value]) => ({ name, value }));
  }
  return [];
}

function outField(state: RunState, fallback: string): string {
  return cfgString(state, 'outputField', fallback).trim() || fallback;
}

function ctxFor(state: RunState, item: Item, index: number): ExpressionContext {
  return createExpressionContext({
    json: item.json,
    index,
    nodes: state.namedOutputs,
    vars: state.options.variables ?? {},
    workflow: { id: state.workflow.id, name: state.workflow.name },
    execution: { id: state.executionMeta.id, mode: state.executionMeta.mode },
    now: state.runDate,
  });
}

/* ----------------------------- Conditions ----------------------------- */

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const cleaned = trimmed.replace(/[$,]/g, '');
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function looseEquals(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === undefined || left === null || right === undefined || right === null) {
    return (left ?? null) === (right ?? null);
  }
  if (typeof left === 'boolean' || typeof right === 'boolean') {
    const normalize = (v: unknown) => (typeof v === 'boolean' ? v : String(v).toLowerCase() === 'true' ? true : String(v).toLowerCase() === 'false' ? false : v);
    return normalize(left) === normalize(right);
  }
  if (Array.isArray(left) || Array.isArray(right) || isPlainObject(left) || isPlainObject(right)) {
    try {
      return JSON.stringify(left) === JSON.stringify(right);
    } catch {
      return false;
    }
  }
  const ln = toFiniteNumber(left);
  const rn = toFiniteNumber(right);
  if (ln !== null && rn !== null) return ln === rn;
  return String(left).trim() === String(right).trim();
}

function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string') return value.trim() === '';
  if (Array.isArray(value)) return value.length === 0;
  if (isPlainObject(value)) return Object.keys(value).length === 0;
  return false;
}

function evaluateCondition(condition: Condition, ctx: ExpressionContext): boolean {
  const operator = String(condition.operator ?? 'equals');
  const left = resolveValue(condition.left ?? '', ctx);
  const right = resolveValue(condition.right ?? '', ctx);

  switch (operator) {
    case 'equals':
      return looseEquals(left, right);
    case 'notEquals':
      return !looseEquals(left, right);
    case 'contains': {
      if (Array.isArray(left)) return left.some((entry) => looseEquals(entry, right));
      if (left === undefined || left === null) return false;
      if (isPlainObject(left)) {
        return Object.keys(left).some((key) => key.toLowerCase().includes(stringifyValue(right).toLowerCase())) ||
          Object.values(left).some((val) => stringifyValue(val).toLowerCase().includes(stringifyValue(right).toLowerCase()));
      }
      return stringifyValue(left).toLowerCase().includes(stringifyValue(right).toLowerCase());
    }
    case 'notContains':
      return !evaluateCondition({ ...condition, operator: 'contains' }, ctx);
    case 'gt':
    case 'gte':
    case 'lt':
    case 'lte': {
      if (left === undefined || left === null || right === undefined || right === null) return false;
      const ln = toFiniteNumber(left);
      const rn = toFiniteNumber(right);
      let cmp: number;
      if (ln !== null && rn !== null) cmp = ln - rn;
      else cmp = stringifyValue(left).localeCompare(stringifyValue(right));
      if (operator === 'gt') return cmp > 0;
      if (operator === 'gte') return cmp >= 0;
      if (operator === 'lt') return cmp < 0;
      return cmp <= 0;
    }
    case 'exists':
      return left !== undefined && left !== null;
    case 'notExists':
      return left === undefined || left === null;
    case 'isEmpty':
      return isEmptyValue(left);
    case 'isNotEmpty':
      return !isEmptyValue(left);
    case 'regex': {
      let regex: RegExp;
      try {
        regex = new RegExp(stringifyValue(right), 'i');
      } catch (err) {
        throw new Error(`Invalid regular expression "${stringifyValue(right)}": ${errorToMessage(err)}`);
      }
      return regex.test(stringifyValue(left));
    }
    default:
      throw new Error(`Unknown condition operator "${operator}".`);
  }
}

function evaluateConditions(state: RunState, ctx: ExpressionContext): boolean {
  const raw = configValue(state, 'conditions');
  let conditions: unknown = raw;
  if (typeof conditions === 'string') {
    try {
      conditions = JSON.parse(conditions);
    } catch {
      conditions = [];
    }
  }
  const list = Array.isArray(conditions) ? conditions.filter(isPlainObject) : [];
  if (list.length === 0) return true;
  const combinator = cfgString(state, 'combinator', 'AND').toUpperCase();
  const results = list.map((entry) =>
    evaluateCondition(
      {
        left: String(entry.left ?? ''),
        operator: (entry.operator ?? 'equals') as Condition['operator'],
        right: entry.right === undefined || entry.right === null ? '' : String(entry.right),
      },
      ctx,
    ),
  );
  return combinator === 'OR' ? results.some(Boolean) : results.every(Boolean);
}

/* ----------------------------- Logic helpers ---------------------------- */

function lookupText(value: unknown): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'object' ? safeJson(value) : String(value).trim();
}

const WEEKDAY_INDEX: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

function parseClockMinutes(raw: string, fallback: number, label: string): number {
  const text = raw.trim();
  if (!text) return fallback;
  const match = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!match) throw new Error(`Time Window ${label} "${text}" is not a time. Use HH:MM like 09:00.`);
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (minutes > 59 || hours > 24 || (hours === 24 && minutes !== 0)) {
    throw new Error(`Time Window ${label} "${text}" is not a valid time. Use 00:00 to 24:00.`);
  }
  return hours * 60 + minutes;
}

function parseWindowDays(raw: string): Set<number> | null {
  const text = raw.trim().toLowerCase();
  if (!text) return null;
  const days = new Set<number>();
  for (const token of text.split(/[\s,]+/).filter(Boolean)) {
    if (token === 'weekdays') {
      for (const day of [1, 2, 3, 4, 5]) days.add(day);
      continue;
    }
    if (token === 'weekends') {
      days.add(0);
      days.add(6);
      continue;
    }
    if (/^[0-6]$/.test(token)) {
      days.add(Number(token));
      continue;
    }
    const index = WEEKDAY_INDEX[token.slice(0, 3)];
    if (index !== undefined) {
      days.add(index);
      continue;
    }
    throw new Error(`Time Window day "${token}" is not valid. Use Mon, Tue, Wed, Thu, Fri, Sat, Sun, or 0-6.`);
  }
  return days;
}

const windowFormatterCache = new Map<string, Intl.DateTimeFormat>();

function wallClockAt(ms: number, timeZone: string): { minutes: number; day: number } {
  let formatter = windowFormatterCache.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    windowFormatterCache.set(timeZone, formatter);
  }
  let day = 0;
  let hour = 0;
  let minute = 0;
  for (const part of formatter.formatToParts(new Date(ms))) {
    if (part.type === 'weekday') day = WEEKDAY_INDEX[part.value.toLowerCase().slice(0, 3)] ?? 0;
    else if (part.type === 'hour') hour = Number(part.value) % 24;
    else if (part.type === 'minute') minute = Number(part.value);
  }
  return { minutes: hour * 60 + minute, day };
}

function timeWindowZone(requested: string, workflowZone: unknown): string {
  const explicit = requested.trim();
  if (explicit) {
    if (!isValidTimeZone(explicit)) {
      throw new Error(`Time Window timezone "${explicit}" is not valid. Use a name like America/New_York.`);
    }
    return explicit;
  }
  if (typeof workflowZone === 'string' && isValidTimeZone(workflowZone)) return workflowZone.trim();
  try {
    const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (local && isValidTimeZone(local)) return local;
  } catch {
    // Use UTC when Intl is unavailable.
  }
  return 'UTC';
}

/* ------------------------------- Demo AI ------------------------------ */

function splitSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const matches = clean.match(/[^.!?]+[.!?]+(?:["')\]]+)?|[^.!?]+$/g);
  return (matches ?? [clean]).map((s) => s.trim()).filter(Boolean);
}

function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

function demoSummarize(text: string, rawMaxWords: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const maxWords = Math.min(2000, Math.max(1, Math.floor(Number.isFinite(rawMaxWords) ? rawMaxWords : 80)));
  if (wordCount(clean) <= maxWords) return clean;
  const sentences = splitSentences(clean);
  let out = '';
  for (const sentence of sentences) {
    const candidate = out ? `${out} ${sentence}` : sentence;
    if (wordCount(candidate) > maxWords) break;
    out = candidate;
  }
  // Prefer whole sentences so the summary never stops mid-thought. Only trim
  // inside a sentence when even the first sentence is longer than the limit.
  if (out) return out;
  const words = clean.split(/\s+/);
  const clipped = words.slice(0, maxWords).join(' ').replace(/[\s,;:.!?-]+$/, '');
  return words.length > maxWords ? `${clipped}…` : clipped;
}

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Common field-name variants mapped to the short key people usually ask for. */
const KEY_ALIASES: Record<string, string> = {
  full_name: 'name',
  customer_name: 'name',
  client_name: 'name',
  lead_name: 'name',
  contact_name: 'name',
  email_address: 'email',
  email_addr: 'email',
  e_mail: 'email',
  mail: 'email',
  company_name: 'company',
  organization: 'company',
  organisation: 'company',
  org: 'company',
  employer: 'company',
  phone_number: 'phone',
  mobile_number: 'phone',
  telephone: 'phone',
  tel: 'phone',
  total_amount: 'amount',
  invoice_amount: 'amount',
  invoice_total: 'amount',
  amount_due: 'amount',
  total_due: 'amount',
  grand_total: 'amount',
  amount_usd: 'amount',
  amount_eur: 'amount',
  amount_gbp: 'amount',
  price: 'amount',
  cost: 'amount',
  budget_usd: 'budget',
  budget_eur: 'budget',
  budget_gbp: 'budget',
  total_budget: 'budget',
  invoice_number: 'invoice',
  invoice_no: 'invoice',
  invoice_id: 'invoice',
  invoice_num: 'invoice',
  due_date: 'due',
  payment_due: 'due',
  date_due: 'due',
  priority_level: 'priority',
  urgency: 'priority',
  company_size: 'size',
  number_of_employees: 'size',
  employees: 'size',
  lead_score: 'score',
  fit_score: 'score',
  website_url: 'website',
  web_site: 'website',
  url: 'website',
  linkedin_profile: 'linkedin',
  linkedin_url: 'linkedin',
  job_title: 'title',
  role: 'title',
  position: 'title',
  pain_point: 'need',
  pain_points: 'need',
  goal: 'need',
  use_case: 'need',
  requirement: 'need',
};

function canonicalKey(raw: string): string {
  const normalized = normalizeKey(raw);
  return KEY_ALIASES[normalized] ?? normalized;
}

const CURRENCY_PREFIX = /^(?:[$€£¥₹]|usd|eur|gbp|cad|aud|inr|jpy|chf)\s*/i;
const CURRENCY_SUFFIX = /\s*(?:[$€£¥₹]|usd|eur|gbp|cad|aud|inr|jpy|chf)$/i;
const IDENTIFIER_FIELDS = /(^|_)(phone|mobile|tel|invoice|id|zip|postal|account|order|sku|reference|ref)($|_)/;

function coerceDemoValue(raw: string, key = ''): unknown {
  const text = raw.trim();
  if (/^(true|false)$/i.test(text)) return /^true$/i.test(text);
  if (/^null$/i.test(text)) return null;

  let body = text;
  let hadCurrency = false;
  if (CURRENCY_PREFIX.test(body)) {
    body = body.replace(CURRENCY_PREFIX, '');
    hadCurrency = true;
  }
  if (CURRENCY_SUFFIX.test(body)) {
    body = body.replace(CURRENCY_SUFFIX, '');
    hadCurrency = true;
  }
  body = body.trim();
  if (!body) return text;

  // Phone numbers, invoice numbers, ZIP codes, and similar IDs stay text unless written as money.
  if (!hadCurrency && IDENTIFIER_FIELDS.test(canonicalKey(key))) return text;

  const magnitude = /^(-?\d[\d,]*(?:\.\d+)?)\s*([km])$/i.exec(body);
  const numericBody = magnitude ? magnitude[1] : body;
  const plainNumber = /^-?\d+(?:\.\d+)?$/;
  const groupedNumber = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
  if (!plainNumber.test(numericBody) && !groupedNumber.test(numericBody)) return text;
  let value = Number(numericBody.replace(/,/g, ''));
  if (!Number.isFinite(value)) return text;
  if (magnitude) value *= /^m$/i.test(magnitude[2]) ? 1_000_000 : 1_000;
  return value;
}

function demoExtract(text: string, schema: string): Record<string, unknown> {
  const requestedRaw = schema.split(',').map(normalizeKey).filter(Boolean);
  const requested = requestedRaw.map(canonicalKey);
  const pairs: Record<string, unknown> = {};

  const store = (rawKey: string, value: unknown) => {
    const key = normalizeKey(rawKey);
    if (!key || /^(https?|mailto|ftp)$/.test(key)) return;
    const coerced = typeof value === 'string' ? coerceDemoValue(value, key) : value;
    pairs[key] = coerced;
    const canonical = canonicalKey(key);
    if (!(canonical in pairs)) pairs[canonical] = coerced;
  };

  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (isPlainObject(parsed)) {
        for (const [key, value] of Object.entries(parsed)) {
          if (value === null || value === undefined) continue;
          store(key, value);
        }
      }
    } catch {
      // Not JSON; fall through to line parsing.
    }
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[-*•]\s*/, '');
    if (!line) continue;
    const match = /^([A-Za-z][A-Za-z0-9 _/()-]*?)\s*:\s*(.+?)\s*$/.exec(line);
    if (!match) continue;
    store(match[1], match[2]);
  }

  const result: Record<string, unknown> = {};
  if (requested.length > 0) {
    for (let i = 0; i < requestedRaw.length; i += 1) {
      const raw = requestedRaw[i];
      const canonical = requested[i];
      if (raw in pairs) result[canonical] = pairs[raw];
      else if (canonical in pairs) result[canonical] = pairs[canonical];
    }
  } else {
    for (const [key, value] of Object.entries(pairs)) {
      const canonical = canonicalKey(key);
      if (canonical === key) result[key] = value;
      else if (!(canonical in pairs) && !(canonical in result)) result[canonical] = value;
    }
  }

  if ((requested.length === 0 || requested.includes('email')) && result.email === undefined) {
    const email = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.exec(text);
    if (email) result.email = email[0];
  }
  return result;
}

const CLASSIFY_KEYWORDS: Record<string, string[]> = {
  urgent: [
    'urgent',
    'asap',
    'immediately',
    'emergency',
    'today',
    'right away',
    'outage',
    'locked out',
    'critical',
    'blocked',
    'broken',
    'crashed',
    'down',
    'sos',
    'failing',
  ],
  billing: [
    'billing',
    'bill',
    'charged',
    'charge',
    'charges',
    'refund',
    'invoice',
    'payment',
    'subscription',
    'receipt',
    'pricing',
    'price',
    'overcharged',
  ],
  general: [
    'general',
    'question',
    'hello',
    'hi',
    'help',
    'how do i',
    'information',
    'info',
    'thanks',
    'thank you',
    'feedback',
    'feature request',
  ],
  sales: [
    'sales',
    'pricing',
    'quote',
    'demo',
    'trial',
    'purchase',
    'buy',
    'upgrade',
    'enterprise',
    'interested',
    'seats',
    'license',
    'plan',
  ],
  support: [
    'support',
    'help',
    'issue',
    'problem',
    'not working',
    "doesn't work",
    'troubleshoot',
    'how do i',
    'how can i',
    'fix',
    'assist',
    'assistance',
  ],
  technical: [
    'technical',
    'bug',
    'error',
    'crash',
    'crashed',
    'api',
    'login',
    'password',
    'integration',
    '500',
    'timeout',
    'exception',
    'not loading',
    'blank screen',
  ],
  bug: [
    'bug',
    'error',
    'crash',
    'crashed',
    'broken',
    'not working',
    "doesn't work",
    '500',
    'timeout',
    'exception',
    'glitch',
  ],
  feature: [
    'feature request',
    'feature',
    'please add',
    'would love',
    'roadmap',
    'suggestion',
    'wishlist',
    'new feature',
    'add support for',
  ],
  feedback: ['feedback', 'suggestion', 'improvement', 'review', 'love it', 'thoughts', 'survey', 'nps'],
  spam: [
    'unsubscribe',
    'casino',
    'lottery',
    'winner',
    'crypto giveaway',
    'click here',
    'seo services',
    'limited time offer',
    'buy followers',
  ],
  finance: [
    'finance',
    'budget',
    'forecast',
    'expense',
    'revenue',
    'pricing',
    'profit',
    'cost',
    'accounting',
    'cash flow',
  ],
  account: [
    'account',
    'password',
    'login',
    'sign in',
    'profile',
    'email address',
    'locked out',
    'access',
    'reset',
    '2fa',
    'verification',
  ],
  security: [
    'security',
    'breach',
    'phishing',
    'unauthorized',
    'suspicious',
    'vulnerability',
    'hacked',
    'fraud',
    'malware',
    'data leak',
  ],
  shipping: [
    'shipping',
    'delivery',
    'package',
    'tracking',
    'courier',
    'arrived',
    'shipment',
    'order status',
    'late order',
  ],
  legal: [
    'legal',
    'contract',
    'terms',
    'gdpr',
    'compliance',
    'lawsuit',
    'liability',
    'agreement',
    'privacy policy',
  ],
  hr: [
    'hr',
    'hiring',
    'candidate',
    'resume',
    'payroll',
    'leave',
    'onboarding',
    'employee',
    'job application',
    'benefits',
  ],
  other: [],
  unknown: [],
  misc: [],
};

function countPhrase(haystack: string, phrase: string): number {
  const needle = phrase.trim().toLowerCase();
  if (!needle) return 0;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'gi');
  const matches = haystack.match(regex);
  return matches ? matches.length : 0;
}

function keywordsForLabel(label: string): string[] {
  const key = label.toLowerCase().trim();
  if (Object.prototype.hasOwnProperty.call(CLASSIFY_KEYWORDS, key)) return CLASSIFY_KEYWORDS[key];
  const words = key.split(/[^a-z0-9]+/).filter(Boolean);
  const keywords = new Set<string>();
  if (words.length > 1 && key) keywords.add(key);
  for (const word of words) {
    if (word.length < 2) continue;
    keywords.add(word);
    // A custom multi-word label like "bug report" should inherit the signals
    // of any known word it contains.
    if (Object.prototype.hasOwnProperty.call(CLASSIFY_KEYWORDS, word)) {
      for (const keyword of CLASSIFY_KEYWORDS[word]) keywords.add(keyword);
    }
    if (word.length > 4 && word.endsWith('ies')) keywords.add(`${word.slice(0, -3)}y`);
    else if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) keywords.add(word.slice(0, -1));
    else if (word.length > 2 && !word.endsWith('s')) {
      if (word.endsWith('y') && !/[aeiou]y$/.test(word)) keywords.add(`${word.slice(0, -1)}ies`);
      else keywords.add(`${word}s`);
    }
  }
  return [...keywords];
}

const KNOWLEDGE_STOP_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'your', 'all', 'can', 'her', 'was', 'one', 'our',
  'out', 'has', 'have', 'from', 'this', 'that', 'with', 'what', 'when', 'where', 'which', 'who', 'how',
  'why', 'does', 'did', 'will', 'would', 'could', 'should', 'about', 'into', 'than', 'then', 'them',
  'they', 'there', 'their', 'its', 'is', 'to', 'of', 'in', 'on', 'a', 'an', 'or', 'be', 'do', 'as',
  'at', 'by', 'if', 'me', 'my', 'so', 'up', 'we', 'it', 'i', 'am', 'any', 'get', 'got',
]);

function knowledgeTokens(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9']+/g) ?? [];
  return words
    .map((word) => word.replace(/'s$/, ''))
    .filter((word) => word.length >= 2 && !KNOWLEDGE_STOP_WORDS.has(word));
}

function demoClassify(text: string, categories: string[]): { category: string; confidence: number; reason: string } {
  const lower = text.toLowerCase();
  const scored = categories.map((label, index) => {
    const key = label.toLowerCase().trim();
    const keywordSet = new Set<string>(keywordsForLabel(label));
    let score = 0;
    const matched: string[] = [];
    for (const keyword of keywordSet) {
      const count = countPhrase(lower, keyword);
      if (count > 0) {
        score += count;
        matched.push(keyword);
      }
    }
    return { label, index, score, matched };
  });
  const ranked = [...scored].sort((a, b) => b.score - a.score || a.index - b.index);
  const top = ranked[0];
  const runnerUp = ranked[1];
  const gap = top.score - (runnerUp?.score ?? 0);
  const confidence =
    top.score === 0 ? 0.6 : Math.round(Math.min(0.95, 0.6 + 0.1 * top.score + 0.05 * gap) * 100) / 100;
  const reason =
    top.score > 0
      ? `Demo classifier: matched ${top.matched.slice(0, 4).join(', ')} for "${top.label}".`
      : `Demo classifier: no strong keyword signals, so "${top.label}" was chosen by order.`;
  return { category: top.label, confidence, reason };
}

const POSITIVE_WORDS = [
  'love',
  'great',
  'awesome',
  'thanks',
  'thank you',
  'happy',
  'excellent',
  'amazing',
  'good',
  'helpful',
  'perfect',
  'delighted',
  'wonderful',
  'appreciate',
  'resolved',
  'glad',
  'fantastic',
  'smooth',
];
const NEGATIVE_WORDS = [
  'angry',
  'terrible',
  'awful',
  'hate',
  'worst',
  'broken',
  'charged twice',
  'overcharged',
  'frustrated',
  'frustrating',
  'disappointed',
  'urgent',
  'locked out',
  'bad',
  'poor',
  'never works',
  'failed',
  'failure',
  'crash',
  'crashed',
  'bug',
  'cancel',
  'scam',
  'ridiculous',
  'unacceptable',
  'refund',
];

function demoClassifySentiment(text: string): { sentiment: 'positive' | 'neutral' | 'negative'; score: number; reason: string } {
  const lower = text.toLowerCase();
  let positive = 0;
  let negative = 0;
  for (const word of POSITIVE_WORDS) positive += countPhrase(lower, word);
  for (const word of NEGATIVE_WORDS) negative += countPhrase(lower, word);
  const total = positive + negative;
  let sentiment: 'positive' | 'neutral' | 'negative' = 'neutral';
  if (positive > negative) sentiment = 'positive';
  else if (negative > positive) sentiment = 'negative';
  const rawScore = total === 0 ? 0 : (positive - negative) / total;
  const strength = total === 0 ? 0 : Math.min(1, 0.35 + 0.13 * total);
  const score = Math.round(rawScore * strength * 100) / 100;
  const reason =
    total === 0
      ? 'Demo sentiment: no strong positive or negative words found.'
      : `Demo sentiment: ${positive} positive and ${negative} negative signal${total === 1 ? '' : 's'}.`;
  return { sentiment, score, reason };
}

const IDEA_STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'to', 'of', 'in', 'on', 'for', 'with', 'that', 'this', 'when', 'from', 'into',
  'your', 'their', 'our', 'are', 'was', 'were', 'have', 'has', 'had', 'not', 'but', 'you', 'they', 'them', "it's",
  'can', 'will', 'just', 'only', 'more', 'most', 'very', 'about', 'what', 'which', 'who', 'how', 'why', 'than',
  'then', 'also', 'make', 'makes', 'made', 'does', 'doesn', "doesn't", 'need',
]);

function cleanIdeaText(raw: string): string {
  return raw
    .replace(/…/g, ' ')
    .replace(/\.{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[-•*\d.)\s]+/, '')
    .replace(/[\s,;:.!?-]+$/, '')
    .trim();
}

function ideaWords(text: string): Set<string> {
  const words = cleanIdeaText(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !IDEA_STOP_WORDS.has(word))
    .map((word) => (word.length > 4 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word));
  return new Set(words);
}

function ideasAreSimilar(a: string, b: string): boolean {
  const wordsA = ideaWords(a);
  const wordsB = ideaWords(b);
  if (wordsA.size === 0 || wordsB.size === 0) return false;
  const keyA = [...wordsA].slice(0, 3).join(' ');
  const keyB = [...wordsB].slice(0, 3).join(' ');
  if (keyA && keyA === keyB) return true;
  let shared = 0;
  for (const word of wordsA) if (wordsB.has(word)) shared += 1;
  const union = wordsA.size + wordsB.size - shared;
  return union > 0 && shared / union >= 0.34;
}

function takeawayIdeas(text: string): string[] {
  const ideas: string[] = [];
  const add = (raw: string) => {
    const clean = cleanIdeaText(raw);
    if (!clean || wordCount(clean) < 4) return;
    if (ideas.some((existing) => ideasAreSimilar(existing, clean))) return;
    ideas.push(clean);
  };

  for (const sentence of splitSentences(text)) add(sentence);

  if (ideas.length < 3) {
    for (const sentence of splitSentences(text)) {
      const clauses = sentence
        .replace(/[.!?]+$/, '')
        .split(/\s*(?:,\s*(?:then|and)\s+|,\s*|;\s*|\s+and\s+)\s*/i)
        .map((part) => part.trim().replace(/^(?:and|then|but|so)\s+/i, ''));
      for (const clause of clauses) {
        if (ideas.length >= 3) break;
        add(clause);
      }
      if (ideas.length >= 3) break;
    }
  }

  const fillers = [
    'Use live time only for decisions that need it',
    'Write down the outcome before the call ends',
    'Give every decision a clear owner',
    'Share the notes where the whole team can find them',
  ];
  for (const filler of fillers) {
    if (ideas.length >= 3) break;
    add(filler);
  }
  return ideas.slice(0, 3);
}

function socialHook(text: string): string {
  const lower = text.toLowerCase();
  if (/\b(meetings?|remote|async|hybrid work|team communication)\b/.test(lower)) {
    return "Remote work doesn't need more meetings. It needs better ones:";
  }
  if (/\b(ai|automation|agents?|workflows?|llm)\b/.test(lower)) {
    return 'The teams getting real value from AI start with the boring work:';
  }
  if (/\b(customers?|support|service|onboarding)\b/.test(lower)) {
    return 'Great customer experiences are built from small, reliable habits:';
  }
  if (/\b(product|launch|growth|marketing)\b/.test(lower)) {
    return 'A few lessons worth stealing for your next launch:';
  }
  return 'A few ideas worth borrowing this week:';
}

const IRREGULAR_GERUNDS: Record<string, string> = {
  run: 'running',
  set: 'setting',
  get: 'getting',
  put: 'putting',
  cut: 'cutting',
  ship: 'shipping',
  stop: 'stopping',
  plan: 'planning',
  drop: 'dropping',
  chat: 'chatting',
  tag: 'tagging',
  map: 'mapping',
  make: 'making',
  take: 'taking',
  write: 'writing',
  drive: 'driving',
};

const NON_VERB_OPENERS = new Set([
  'a', 'an', 'the', 'my', 'our', 'their', 'your', 'this', 'that', 'these', 'those', 'more', 'less', 'better',
  'faster', 'all', 'new', 'some', 'any', 'customer', 'customers', 'sales', 'support', 'lead', 'leads', 'data',
  'email', 'emails', 'inbox', 'onboarding', 'need', 'needs', 'needed', 'want', 'wants', 'wanted', 'looking',
  'hoping', 'trying', 'struggling', 'having', 'with', 'for', 'to', 'we', 'i', 'you',
]);

function asGerund(phrase: string): string {
  const clean = phrase.trim().replace(/[.!?]+$/, '');
  const match = /^([A-Za-z]+)([\s\S]*)$/.exec(clean);
  if (!match) return clean;
  const first = match[1];
  const lower = first.toLowerCase();
  let gerund = IRREGULAR_GERUNDS[lower];
  if (!gerund) {
    if (/ie$/.test(lower)) gerund = `${first.slice(0, -2)}ying`;
    else if (/[^aeiou]e$/i.test(first)) gerund = `${first.slice(0, -1)}ing`;
    else gerund = `${first}ing`;
  }
  return `${gerund}${match[2]}`;
}

function describeNeed(need: string): string {
  const trimmed = need.trim().replace(/[.!?]+$/, '');
  const first = (trimmed.split(/\s+/)[0] ?? '').toLowerCase();
  if (!first || NON_VERB_OPENERS.has(first)) return `this: ${trimmed}`;
  return asGerund(trimmed);
}

function demoAgentReply(params: { systemPrompt: string; prompt: string; json: Record<string, unknown> }): string {
  const prompt = params.prompt.trim();

  const sales = /Write a personalized reply to\s+([\s\S]+?)\s+at\s+([\s\S]+?)\.\s*They want:\s*([\s\S]*?)\.\s*Budget:\s*([\s\S]*?)\.\s*Mention that we can help them launch within\s+([\s\S]*?)\s+and propose a 20-minute call/i.exec(
    prompt,
  );
  if (sales) {
    const name = sales[1].trim();
    const company = sales[2].trim();
    const need = sales[3].trim();
    const timeline = sales[5].trim();
    const first = name.split(/\s+/)[0] || name;
    return `Hi ${first},\n\nThanks for reaching out about ${describeNeed(need)} at ${company}. It sounds like a worthwhile thing to solve now.\n\nWe can help you launch within ${timeline}, with a setup tailored to how your team works. I'd love to show you what that looks like for ${company} on a 20-minute call. Would Thursday or Friday work for you?\n\nBest,\nThe Terressamation Team`;
  }

  const support = /Write a short support reply for\s+([\s\S]+?)\.\s*Their issue:\s*([\s\S]+)$/i.exec(prompt);
  if (support) {
    const first = (support[1].trim().split(/\s+/)[0] || support[1].trim()).replace(/[.,]$/, '');
    const issue = support[2].trim();
    const billing = /refund|charge|billing|invoice|subscription|overcharg/i.test(issue);
    const lockedOut = /locked out|can't log in|cannot log in|can’t log in|no access|lost access|sign in/i.test(issue);
    let action = "I've flagged this for our on-call team so we can make it right today.";
    if (billing && lockedOut) {
      action =
        "I've asked our billing lead to reverse the duplicate charge today, and our on-call team is already working to restore your team's access.";
    } else if (billing) {
      action = "I've looped in our billing lead so we can sort out the charge and make it right today.";
    }
    return `Hi ${first},\n\nI'm sorry for the trouble here — I can see this needs urgent attention. ${action} Your issue is now at the top of our queue.\n\nNext step: I'll follow up within the hour with an update and a fix. If anything changes, reply to this message and it comes straight to me.\n\nBest,\nThe Support Team`;
  }

  const meeting = /Write a follow-up email for this meeting\.\s*Attendees:\s*([\s\S]*?)\s*Notes:\s*([\s\S]*?)\s*Include a short recap and clear owners/i.exec(
    prompt,
  );
  if (meeting) {
    const attendees = meeting[1]
      .split(/,|\band\b/i)
      .map((n) => n.trim().replace(/[.;]+$/, ''))
      .filter(Boolean)
      .map((n) => n.split(/\s+/)[0]);
    let greeting = 'Hi team';
    if (attendees.length === 1) greeting = `Hi ${attendees[0]}`;
    else if (attendees.length === 2) greeting = `Hi ${attendees[0]} and ${attendees[1]}`;
    else if (attendees.length > 2) greeting = `Hi ${attendees.slice(0, -1).join(', ')}, and ${attendees[attendees.length - 1]}`;
    const bullets = splitSentences(meeting[2])
      .map((sentence) => `• ${sentence}`)
      .join('\n');
    return `${greeting},\n\nThanks for a productive meeting. Here's the quick recap and who owns what:\n\n${bullets}\n\nNext step: reply-all with anything I missed, and I'll check in before the end of the week to confirm everything is on track.\n\nBest,\nThe Project Team`;
  }

  const interview = /Write a short interview invite for\s+([\s\S]+?)\s+for the\s+([\s\S]+?)\s+role\./i.exec(prompt);
  if (interview) {
    const first = (interview[1].trim().split(/\s+/)[0] || interview[1].trim()).replace(/[.,]$/, '');
    const role = interview[2].trim();
    return `Hi ${first},\n\nThanks for applying for the ${role} role. Your experience stood out, and we would like to talk.\n\nWe would love to invite you to a 30-minute intro call this week. Would Tuesday or Wednesday work for you?\n\nBest,\nThe Hiring Team`;
  }

  const stories = [...prompt.matchAll(/^\s*\d+\.\s+(.+?)\s+\((\d+)\s+points?\)\s*$/gim)].map((m) => ({
    title: m[1].trim(),
    score: m[2].trim(),
  }));
  if (/morning brief/i.test(prompt) && stories.length > 0) {
    const tails = [
      'Leading the conversation today.',
      'A signal that builders are watching closely.',
      'Worth a quick scan before stand-up.',
      'A useful angle to keep on your radar.',
      'One to revisit over the weekend.',
    ];
    const lines = stories.slice(0, 5).map((story, i) => {
      const points = `${story.score} ${story.score === '1' ? 'point' : 'points'}`;
      return `${i + 1}. ${story.title} (${points}) — ${tails[i] ?? 'Worth a look.'}`;
    });
    return `Good morning. ${stories.length === 3 ? 'Three' : `${stories.length}`} stories worth your coffee:\n\n${lines.join('\n')}\n\nThat's your signal for today.`;
  }

  const linkedin = /Turn this summary into a sharp LinkedIn post[\s\S]*?:\s*([\s\S]+)$/i.exec(prompt);
  if (linkedin) {
    const source = linkedin[1].trim();
    const ideas = takeawayIdeas(source);
    const bullets = ideas.map((idea) => `• ${cleanIdeaText(idea)}.`).join('\n');
    return `${socialHook(source)}\n\n${bullets}\n\nWhat would you add to this list?`;
  }

  const details = Object.entries(params.json)
    .filter(([key]) => !key.startsWith('_'))
    .slice(0, 4)
    .map(([key, value]) => `• ${key.replace(/_/g, ' ')}: ${clipText(stringifyValue(value), 130)}`)
    .join('\n');
  const gist = clipText(prompt || JSON.stringify(params.json), 180);
  return `Here's a concise first pass for your request:\n\n${details || `• ${gist}`}\n\nI kept it focused and ready to edit. Tell me if you want it shorter, warmer, or more direct.`;
}

/* --------------------------- CSV helper ------------------------------- */

function parseCsvRows(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (quoted) {
      if (ch === '"') {
        if (source[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"' && field === '') {
      quoted = true;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && source[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((cell) => cell.trim() !== ''));
}

/* ------------------------------- AI glue ------------------------------ */

interface AiSettings {
  provider: AIProvider;
  credential?: CredentialData;
  model: string;
  temperature: number;
}

function aiSettings(state: RunState): AiSettings {
  const rawProvider = cfgString(state, 'provider', 'demo').trim() as AIProvider;
  if (!AI_PROVIDERS.includes(rawProvider)) {
    throw new Error(`Unknown AI provider "${String(rawProvider)}". Use demo, ollama, openai, or horde.`);
  }
  let credential: CredentialData | undefined;
  if (rawProvider === 'ollama' || rawProvider === 'openai') {
    const credentialId = cfgString(state, 'credentialId', '').trim();
    if (credentialId) {
      const found = state.options.credentials?.[credentialId];
      if (!found) {
        throw new Error(
          `Connection not found for "${state.node.name}". Pick a saved connection in the node settings, or add one under Connections.`,
        );
      }
      if (rawProvider === 'ollama' && found.type !== 'ai-ollama') {
        throw new Error(`Connection "${found.name}" is not an Ollama connection. Pick an Ollama connection or change the provider.`);
      }
      if (rawProvider === 'openai' && found.type !== 'ai-openai') {
        throw new Error(`Connection "${found.name}" is not an OpenAI-compatible connection.`);
      }
      credential = found.data;
    }
  }
  const model = cfgString(state, 'model', '').trim();
  const rawTemp = cfgNumber(state, 'temperature', 0.4);
  return { provider: rawProvider, credential, model, temperature: rawTemp };
}

function callAi(state: RunState, settings: AiSettings, messages: ChatMessage[]) {
  return completeChat({
    provider: settings.provider,
    credential: settings.credential,
    model: settings.model || undefined,
    messages,
    temperature: settings.temperature,
    fetchImpl: state.fetchImpl,
  });
}

function parseAiObject(text: string, label: string): Record<string, unknown> {
  const parsed = parseJsonLoose(text);
  if (!isPlainObject(parsed)) throw new Error(`${label} returned JSON that is not an object.`);
  return parsed;
}

/* ------------------------------ Code node ----------------------------- */

type AsyncFn = (...args: unknown[]) => Promise<unknown>;

function compileCode(code: string): AsyncFn {
  try {
    const ctor = Object.getPrototypeOf(async function () {}).constructor as new (...args: string[]) => AsyncFn;
    return new ctor('$input', '$json', '$itemIndex', '$now', 'input', 'console', 'fetch', code);
  } catch (err) {
    throw new Error(`Code has a syntax error: ${errorToMessage(err)}`);
  }
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function makeLogConsole(state: RunState): Console {
  const write = (level: string) => (...args: unknown[]) => {
    if (state.logs.length >= 200) return;
    const line = args
      .map((arg) => (typeof arg === 'string' ? arg : isPlainObject(arg) || Array.isArray(arg) ? safeJson(arg) : String(arg)))
      .join(' ');
    state.logs.push(level === 'log' ? line : `[${level}] ${line}`);
  };
  return {
    log: write('log'),
    info: write('info'),
    warn: write('warn'),
    error: write('error'),
    debug: write('debug'),
  } as unknown as Console;
}

function entriesToItems(result: unknown): Item[] {
  const entries = Array.isArray(result) ? result : [result];
  const items: Item[] = [];
  for (const entry of entries) {
    if (entry === undefined) continue;
    if (
      isPlainObject(entry) &&
      'json' in entry &&
      Object.keys(entry).length === 1 &&
      isPlainObject(entry.json)
    ) {
      items.push({ json: { ...entry.json } });
    } else if (isPlainObject(entry)) {
      items.push({ json: { ...entry } });
    } else {
      items.push({ json: { value: entry } });
    }
  }
  return items;
}

async function executeCode(state: RunState): Promise<Item[]> {
  const code = cfgString(state, 'code', '');
  if (!code.trim()) throw new Error('Code node has no code. Add JavaScript in the node settings.');
  const mode = cfgString(state, 'mode', 'all') === 'each' ? 'each' : 'all';
  const fn = compileCode(code);
  const nowIso = state.runDate.toISOString();
  const inputItems = state.inputItems;
  const consoleProxy = makeLogConsole(state);
  const makeInput = (current?: Item) => ({
    all: () => inputItems,
    first: () => inputItems[0],
    last: () => inputItems[inputItems.length - 1],
    item: current,
  });

  if (mode === 'all') {
    let raw: unknown;
    try {
      raw = await fn(makeInput(inputItems[0]), inputItems[0]?.json ?? {}, 0, nowIso, inputItems, consoleProxy, state.fetchImpl);
    } catch (err) {
      throw new Error(`Code failed: ${errorToMessage(err)}`);
    }
    if (raw === undefined || raw === null) return [];
    return entriesToItems(raw);
  }

  const output: Item[] = [];
  for (let i = 0; i < inputItems.length; i += 1) {
    const item = inputItems[i];
    let raw: unknown;
    try {
      raw = await fn(makeInput(item), item.json, i, nowIso, inputItems, consoleProxy, state.fetchImpl);
    } catch (err) {
      throw new Error(`Code failed on item ${i + 1}: ${errorToMessage(err)}`);
    }
    if (raw === undefined) {
      output.push({ json: { ...item.json } });
      continue;
    }
    if (raw === null) continue;
    output.push(...entriesToItems(raw));
  }
  return output;
}

/* ------------------------------ HTTP nodes ---------------------------- */

async function executeHttp(state: RunState): Promise<Item[]> {
  const results: Item[] = [];
  const method = cfgString(state, 'method', 'GET').toUpperCase();
  const timeoutSec = Math.min(120, Math.max(1, cfgNumber(state, 'timeout', 20)));
  const bodyType = cfgString(state, 'bodyType', 'json').toLowerCase();
  const credentialId = cfgString(state, 'credentialId', '').trim();
  const credentialHeaders: Record<string, string> = {};
  if (credentialId) {
    const credential = state.options.credentials?.[credentialId];
    if (!credential) {
      throw new Error(
        `Connection not found for "${state.node.name}". Pick a saved connection in the node settings, or add one under Connections.`,
      );
    }
    if (isPlainObject(credential.data.headers)) {
      for (const [key, value] of Object.entries(credential.data.headers)) {
        if (key.trim()) credentialHeaders[key.trim()] = String(value);
      }
    }
  }
  const rawHeaders = normalizeKv(configValue(state, 'headers'));
  const rawQuery = normalizeKv(configValue(state, 'query'));
  const rawUrl = cfgString(state, 'url', '');
  const rawBody = configValue(state, 'body');

  for (let i = 0; i < state.inputItems.length; i += 1) {
    const item = state.inputItems[i];
    const ctx = ctxFor(state, item, i);
    const urlText = resolveText(rawUrl, ctx).trim();
    if (!urlText) throw new Error('HTTP Request needs a URL.');
    if (!/^https?:\/\//i.test(urlText)) {
      throw new Error(`HTTP URL must start with http:// or https:// (got "${redactUrl(urlText)}").`);
    }
    let url: URL;
    try {
      url = new URL(urlText);
    } catch {
      throw new Error(`HTTP URL is not valid: "${redactUrl(urlText)}".`);
    }
    for (const entry of rawQuery) {
      const name = entry.name.trim();
      if (!name) continue;
      const value = resolveValue(entry.value, ctx);
      url.searchParams.append(name, value === undefined || value === null ? '' : stringifyValue(value));
    }

    const headers: Record<string, string> = { ...credentialHeaders };
    for (const entry of rawHeaders) {
      const name = entry.name.trim();
      if (!name) continue;
      const value = resolveValue(entry.value, ctx);
      headers[name] = value === undefined || value === null ? '' : stringifyValue(value);
    }
    const hasHeader = (name: string) => Object.keys(headers).some((key) => key.toLowerCase() === name.toLowerCase());

    let requestBody: string | undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      const resolvedBody = resolveValue(rawBody, ctx);
      if (bodyType === 'form') {
        let object: Record<string, unknown>;
        if (isPlainObject(resolvedBody)) {
          object = resolvedBody;
        } else if (typeof resolvedBody === 'string' && resolvedBody.trim()) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(resolvedBody);
          } catch {
            throw new Error('HTTP form body must be a JSON object of field names and values.');
          }
          if (!isPlainObject(parsed)) throw new Error('HTTP form body must be a JSON object of field names and values.');
          object = parsed;
        } else {
          object = {};
        }
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries(object)) {
          if (value === undefined || value === null) continue;
          params.append(key, stringifyValue(value));
        }
        requestBody = params.toString();
        if (!hasHeader('content-type')) headers['Content-Type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
      } else if (bodyType === 'text') {
        requestBody =
          resolvedBody === undefined || resolvedBody === null
            ? ''
            : typeof resolvedBody === 'string'
              ? resolvedBody
              : stringifyValue(resolvedBody);
        if (!hasHeader('content-type')) headers['Content-Type'] = 'text/plain; charset=utf-8';
      } else {
        let data: unknown = resolvedBody;
        if (typeof data === 'string') {
          const trimmed = data.trim();
          if (!trimmed) data = undefined;
          else {
            try {
              data = JSON.parse(trimmed);
            } catch (err) {
              throw new Error(`HTTP JSON body is not valid JSON: ${errorToMessage(err)}`);
            }
          }
        }
        if (data !== undefined) {
          requestBody = JSON.stringify(data);
          if (!hasHeader('content-type')) headers['Content-Type'] = 'application/json';
        }
      }
    }

    let result: OutboundFetchResult;
    try {
      const init: RequestInit = { method, headers };
      if (requestBody !== undefined) init.body = requestBody;
      const timeout = outboundTimeoutFor(
        state,
        timeoutSec * 1000,
        `HTTP ${method} ${url.host} timed out after ${timeoutSec}s.`,
      );
      result = await fetchOutboundText(state.fetchImpl, url.toString(), init, timeout);
    } catch (err) {
      rethrowIfWorkflowTimedOut(state);
      if (err instanceof OutboundError) {
        if (err.kind === 'timeout' || err.kind === 'blocked') throw new Error(err.message);
        throw new Error(`HTTP ${method} ${url.host} failed: ${err.message}`);
      }
      throw new Error(`HTTP ${method} ${url.host} failed: ${errorToMessage(err)}`);
    }

    const text = result.text;
    let data: unknown = text;
    const contentType = result.headers?.get?.('content-type') ?? '';
    if (text.trim()) {
      if (contentType.toLowerCase().includes('json') || /^[\[{]/.test(text.trim())) {
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
      }
    } else {
      data = null;
    }
    if (!result.ok) {
      const statusText = result.statusText ? ` ${result.statusText}` : '';
      throw new Error(`HTTP ${result.status}${statusText}: ${clipText(text, 240) || 'Request failed'}`);
    }
    const httpInfo = { statusCode: result.status };
    if (isPlainObject(data)) results.push({ json: { ...data, _http: httpInfo } });
    else results.push({ json: { data, _http: httpInfo } });
  }
  return results;
}

async function executeGraphql(state: RunState): Promise<Item[]> {
  const results: Item[] = [];
  const timeoutSec = Math.min(120, Math.max(1, cfgNumber(state, 'timeout', 20)));
  const credentialId = cfgString(state, 'credentialId', '').trim();
  const credentialHeaders: Record<string, string> = {};
  if (credentialId) {
    const credential = state.options.credentials?.[credentialId];
    if (!credential) {
      throw new Error(
        `Connection not found for "${state.node.name}". Pick a saved connection in the node settings, or add one under Connections.`,
      );
    }
    if (isPlainObject(credential.data.headers)) {
      for (const [key, value] of Object.entries(credential.data.headers)) {
        if (key.trim()) credentialHeaders[key.trim()] = String(value);
      }
    }
  }
  const rawHeaders = normalizeKv(configValue(state, 'headers'));
  const rawUrl = cfgString(state, 'url', '');
  const rawQuery = configValue(state, 'query') ?? '';
  const rawVariables = configValue(state, 'variables') ?? '';

  for (let i = 0; i < state.inputItems.length; i += 1) {
    const item = state.inputItems[i];
    const ctx = ctxFor(state, item, i);
    const urlText = resolveText(rawUrl, ctx).trim();
    if (!urlText) throw new Error('GraphQL Request needs an endpoint URL.');
    if (!/^https?:\/\//i.test(urlText)) {
      throw new Error(`GraphQL endpoint must start with http:// or https:// (got "${redactUrl(urlText)}").`);
    }
    let url: URL;
    try {
      url = new URL(urlText);
    } catch {
      throw new Error(`GraphQL endpoint is not valid: "${redactUrl(urlText)}".`);
    }
    const query = resolveText(rawQuery, ctx).trim();
    if (!query) throw new Error('GraphQL Request needs a query.');

    let variables: Record<string, unknown> | undefined;
    const variablesText = resolveText(rawVariables, ctx).trim();
    if (variablesText) {
      let parsedVariables: unknown;
      try {
        parsedVariables = JSON.parse(variablesText);
      } catch (err) {
        throw new Error(`GraphQL variables are not valid JSON: ${errorToMessage(err)}`);
      }
      if (!isPlainObject(parsedVariables)) throw new Error('GraphQL variables must be a JSON object.');
      variables = parsedVariables;
    }

    const headers: Record<string, string> = { ...credentialHeaders };
    for (const entry of rawHeaders) {
      const name = entry.name.trim();
      if (!name) continue;
      const value = resolveValue(entry.value, ctx);
      headers[name] = value === undefined || value === null ? '' : stringifyValue(value);
    }
    const hasHeader = (name: string) => Object.keys(headers).some((key) => key.toLowerCase() === name.toLowerCase());
    if (!hasHeader('content-type')) headers['Content-Type'] = 'application/json';
    if (!hasHeader('accept')) headers.Accept = 'application/json';

    const body: Record<string, unknown> = { query };
    if (variables !== undefined) body.variables = variables;

    let result: OutboundFetchResult;
    try {
      const timeout = outboundTimeoutFor(
        state,
        timeoutSec * 1000,
        `GraphQL ${url.host} timed out after ${timeoutSec}s.`,
      );
      result = await fetchOutboundText(
        state.fetchImpl,
        url.toString(),
        { method: 'POST', headers, body: JSON.stringify(body) },
        timeout,
      );
    } catch (err) {
      rethrowIfWorkflowTimedOut(state);
      if (err instanceof OutboundError) {
        if (err.kind === 'timeout' || err.kind === 'blocked') throw new Error(err.message);
        throw new Error(`GraphQL ${url.host} failed: ${err.message}`);
      }
      throw new Error(`GraphQL ${url.host} failed: ${errorToMessage(err)}`);
    }

    let parsed: unknown = null;
    if (result.text.trim()) {
      try {
        parsed = JSON.parse(result.text);
      } catch {
        parsed = null;
      }
    }
    if (!result.ok) {
      const graphqlErrors =
        isPlainObject(parsed) && Array.isArray(parsed.errors)
          ? parsed.errors
              .map((entry) => (isPlainObject(entry) && typeof entry.message === 'string' ? entry.message : ''))
              .filter(Boolean)
              .join('; ')
          : '';
      const parsedMessage = isPlainObject(parsed) && typeof parsed.message === 'string' ? parsed.message : '';
      const detail = graphqlErrors || parsedMessage || clipText(result.text, 240) || result.statusText || 'Request failed';
      throw new Error(`GraphQL request failed (HTTP ${result.status}): ${detail}`);
    }
    if (!isPlainObject(parsed)) {
      throw new Error(`GraphQL response was not a JSON object (HTTP ${result.status}).`);
    }
    const errors = Array.isArray(parsed.errors) ? parsed.errors : [];
    if (errors.length > 0) {
      const first = errors[0];
      const firstMessage = isPlainObject(first) && typeof first.message === 'string' ? first.message : 'Unknown GraphQL error';
      state.logs.push(`GraphQL returned ${errors.length} error${errors.length === 1 ? '' : 's'}: ${clipText(firstMessage, 200)}`);
    }
    results.push({
      json: {
        data: parsed.data === undefined ? null : parsed.data,
        errors,
        _http: { statusCode: result.status },
      },
    });
  }
  return results;
}

async function postJson(state: RunState, url: string, body: unknown, label: string): Promise<void> {
  let result: OutboundFetchResult;
  try {
    const timeout = outboundTimeoutFor(state, 30_000, `${label} timed out after 30s.`);
    result = await fetchOutboundText(
      state.fetchImpl,
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      timeout,
    );
  } catch (err) {
    rethrowIfWorkflowTimedOut(state);
    if (err instanceof OutboundError) {
      if (err.kind === 'timeout' || err.kind === 'blocked') throw new Error(err.message);
      throw new Error(`${label} request failed: ${err.message}`);
    }
    throw new Error(`${label} request failed: ${errorToMessage(err)}`);
  }
  if (!result.ok) {
    const detail = clipText(result.text, 200);
    throw new Error(`${label} failed (HTTP ${result.status}): ${detail || result.statusText || 'Request failed'}`);
  }
}

/* ----------------------------- Node runner ---------------------------- */

async function executeNode(state: RunState): Promise<ItemsByHandle> {
  const { node, inputItems, inputByHandle } = state;

  switch (node.type) {
    case 'trigger.manual': {
      let data: Record<string, unknown>;
      if (state.options.triggerData !== undefined) {
        const provided = state.options.triggerData;
        data = isPlainObject(provided) ? { ...provided } : { data: provided };
      } else {
        const parsed = parseJsonValue(configValue(state, 'samplePayload'), 'Sample payload');
        data = parsed === undefined ? {} : isPlainObject(parsed) ? parsed : { data: parsed };
      }
      return { main: [{ json: data }] };
    }

    case 'trigger.webhook': {
      const configuredMethod = cfgString(state, 'method', 'POST').toUpperCase();
      const defaultMethod = configuredMethod === 'ANY' ? 'POST' : configuredMethod;
      const provided = state.options.triggerData;
      if (provided !== undefined) {
        if (isPlainObject(provided) && ['body', 'headers', 'method', 'query'].some((key) => key in provided)) {
          return {
            main: [
              {
                json: {
                  body: provided.body === undefined ? {} : provided.body,
                  query: provided.query ?? {},
                  headers: provided.headers ?? {},
                  method: provided.method ?? defaultMethod,
                },
              },
            ],
          };
        }
        return { main: [{ json: { body: provided, query: {}, headers: {}, method: defaultMethod } }] };
      }
      const sample = parseJsonValue(configValue(state, 'sampleBody'), 'Sample body');
      return { main: [{ json: { body: sample ?? {}, query: {}, headers: {}, method: defaultMethod } }] };
    }

    case 'trigger.schedule': {
      const nowIso = state.runDate.toISOString();
      return { main: [{ json: { executedAt: nowIso, scheduledAt: nowIso } }] };
    }

    case 'trigger.form': {
      const provided = state.options.triggerData;
      if (provided !== undefined) {
        if (isPlainObject(provided) && ['body', 'headers', 'method', 'query'].some((key) => key in provided)) {
          return {
            main: [
              {
                json: {
                  body: provided.body === undefined ? {} : provided.body,
                  query: provided.query ?? {},
                  headers: provided.headers ?? {},
                  method: provided.method ?? 'POST',
                },
              },
            ],
          };
        }
        return { main: [{ json: { body: provided, query: {}, headers: {}, method: 'POST' } }] };
      }
      const sample = parseJsonValue(configValue(state, 'sampleBody'), 'Sample submission');
      return { main: [{ json: { body: sample ?? {}, query: {}, headers: {}, method: 'POST' } }] };
    }

    case 'trigger.chat': {
      const provided = state.options.triggerData;
      if (provided !== undefined) {
        const message = isPlainObject(provided.body) && provided.message === undefined
          ? provided.body.message
          : provided.message;
        return {
          main: [
            {
              json: {
                message: message === undefined ? '' : String(message),
                sessionId: typeof provided.sessionId === 'string' ? provided.sessionId : 'web',
                history: Array.isArray(provided.history) ? provided.history : [],
              },
            },
          ],
        };
      }
      return {
        main: [
          {
            json: {
              message: cfgString(state, 'sampleMessage', 'Hello!'),
              sessionId: 'preview',
              history: [],
            },
          },
        ],
      };
    }

    case 'ai.agent': {
      const outputKey = outField(state, 'text');
      const settings = aiSettings(state);
      const systemRaw = configValue(state, 'systemPrompt') ?? '';
      const promptRaw = configValue(state, 'prompt') ?? '';
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const systemPrompt = resolveText(systemRaw, ctx).trim();
        const resolvedPrompt = resolveValue(promptRaw, ctx);
        let prompt =
          resolvedPrompt === undefined || resolvedPrompt === null
            ? ''
            : typeof resolvedPrompt === 'string'
              ? resolvedPrompt
              : JSON.stringify(resolvedPrompt, null, 2);
        prompt = prompt.trim() || JSON.stringify(item.json);
        let text: string;
        if (settings.provider === 'demo') {
          text = demoAgentReply({ systemPrompt, prompt, json: item.json });
        } else {
          const messages: ChatMessage[] = [];
          if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
          messages.push({ role: 'user', content: prompt });
          text = (await callAi(state, settings, messages)).text.trim();
        }
        output.push({ json: { ...item.json, [outputKey]: text } });
      }
      return { main: output };
    }

    case 'ai.summarize': {
      const outputKey = outField(state, 'summary');
      const settings = aiSettings(state);
      const maxWords = cfgNumber(state, 'maxWords', 80);
      const textRaw = configValue(state, 'text') ?? '';
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const text = resolveText(textRaw, ctx).trim();
        let summary: string;
        if (!text) {
          summary = '';
        } else if (settings.provider === 'demo') {
          summary = demoSummarize(text, maxWords);
        } else {
          const messages: ChatMessage[] = [
            { role: 'system', content: 'You are a precise summarizer. Return only the summary, with no preamble.' },
            {
              role: 'user',
              content: `Summarize the following text in at most ${Math.max(1, Math.floor(maxWords))} words. Keep the key facts and the tone.\n\n${text}`,
            },
          ];
          summary = (await callAi(state, settings, messages)).text.trim();
        }
        output.push({ json: { ...item.json, [outputKey]: summary } });
      }
      return { main: output };
    }

    case 'ai.classify': {
      const outputKey = outField(state, 'category');
      const settings = aiSettings(state);
      const textRaw = configValue(state, 'text') ?? '';
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const categories = resolveText(configValue(state, 'categories') ?? '', ctx)
          .split(',')
          .map((label) => label.trim())
          .filter(Boolean);
        if (categories.length === 0) throw new Error('Add at least one category to classify with.');
        const text = resolveText(textRaw, ctx);
        let result: { category: string; confidence: number; reason: string };
        if (settings.provider === 'demo') {
          result = demoClassify(text, categories);
        } else {
          const messages: ChatMessage[] = [
            {
              role: 'system',
              content:
                'You classify text. Reply with JSON only, in this shape: {"category": string, "confidence": number from 0 to 1, "reason": string}. The category must be exactly one of the allowed labels.',
            },
            { role: 'user', content: `Allowed labels: ${categories.join(', ')}\n\nText:\n${text}` },
          ];
          const answer = (await callAi(state, settings, messages)).text;
          const parsed = parseAiObject(answer, 'AI Classifier');
          const rawLabel = stringifyValue(parsed.category).trim();
          const matched =
            categories.find((label) => label.toLowerCase() === rawLabel.toLowerCase()) ??
            categories.find((label) => answer.toLowerCase().includes(label.toLowerCase()));
          if (!matched) {
            throw new Error(`AI Classifier returned "${rawLabel}", which is not one of the allowed labels.`);
          }
          const rawConfidence = Number(parsed.confidence);
          const confidence = Number.isFinite(rawConfidence) ? Math.min(1, Math.max(0, rawConfidence)) : 0.7;
          result = {
            category: matched,
            confidence: Math.round(confidence * 100) / 100,
            reason: stringifyValue(parsed.reason).trim() || `Chose ${matched}.`,
          };
        }
        output.push({
          json: { ...item.json, [outputKey]: result.category, confidence: result.confidence, reason: result.reason },
        });
      }
      return { main: output };
    }

    case 'ai.route': {
      const settings = aiSettings(state);
      const textRaw = configValue(state, 'text') ?? '';
      const output: ItemsByHandle = { category1: [], category2: [], category3: [], fallback: [] };
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const categories = resolveText(configValue(state, 'categories') ?? '', ctx)
          .split(',')
          .map((label) => label.trim())
          .filter(Boolean);
        if (categories.length === 0) throw new Error('Add at least one category to route with.');
        if (categories.length > 3) {
          throw new Error('AI Router supports up to 3 categories. Use AI Classifier and Switch for more.');
        }
        const text = resolveText(textRaw, ctx);
        let category = '';
        if (settings.provider === 'demo') {
          category = demoClassify(text, categories).category;
        } else {
          const messages: ChatMessage[] = [
            {
              role: 'system',
              content:
                'You classify text. Reply with JSON only, in this shape: {"category": string, "confidence": number from 0 to 1, "reason": string}. The category must be exactly one of the allowed labels.',
            },
            { role: 'user', content: `Allowed labels: ${categories.join(', ')}\n\nText:\n${text}` },
          ];
          const answer = (await callAi(state, settings, messages)).text;
          const parsed = parseAiObject(answer, 'AI Router');
          const rawLabel = stringifyValue(parsed.category).trim();
          category =
            categories.find((label) => label.toLowerCase() === rawLabel.toLowerCase()) ??
            categories.find((label) => answer.toLowerCase().includes(label.toLowerCase())) ??
            '';
        }
        const index = categories.findIndex((label) => label.toLowerCase() === category.trim().toLowerCase());
        const handle = index >= 0 && index < 3 ? `category${index + 1}` : 'fallback';
        output[handle].push(item);
      }
      return output;
    }

    case 'ai.knowledge': {
      const outputKey = outField(state, 'answer');
      const settings = aiSettings(state);
      const questionRaw = configValue(state, 'question') ?? '';
      const notesRaw = configValue(state, 'notes') ?? '';
      const topMatches = Math.min(5, Math.max(1, Math.trunc(cfgNumber(state, 'topMatches', 3))));
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const question = resolveText(questionRaw, ctx).trim();
        if (!question) throw new Error('Knowledge Base Answer needs a question.');
        const notes = resolveText(notesRaw, ctx)
          .split(/\r?\n/)
          .map((line) => line.trim())
          .filter(Boolean);
        if (notes.length === 0) throw new Error('Add at least one note: one fact or answer per line.');
        const queryTokens = [...new Set(knowledgeTokens(question))];
        const scored = notes.map((note, index) => {
          const noteTokens = new Set(knowledgeTokens(note));
          const hits = queryTokens.filter((token) => noteTokens.has(token)).length;
          const score = queryTokens.length === 0 ? 0 : Math.round((hits / queryTokens.length) * 100) / 100;
          return { text: note, score, index };
        });
        scored.sort((a, b) => b.score - a.score || a.index - b.index);
        const matches = scored.slice(0, topMatches).map(({ text, score }) => ({ text, score }));
        const best = matches[0];
        let answer: string;
        if (settings.provider === 'demo') {
          answer =
            best && best.score > 0
              ? best.text
              : 'No matching note found. Add a note that uses the key words from the question.';
        } else {
          const contextText = matches.map((entry, index) => `[${index + 1}] ${entry.text}`).join('\n');
          const messages: ChatMessage[] = [
            {
              role: 'system',
              content:
                'You answer questions using only the notes provided. If the notes do not contain the answer, say that you do not know. Keep the answer short and clear.',
            },
            { role: 'user', content: `Notes:\n${contextText}\n\nQuestion: ${question}` },
          ];
          answer = (await callAi(state, settings, messages)).text.trim();
        }
        output.push({
          json: { ...item.json, [outputKey]: answer, matches, score: best?.score ?? 0 },
        });
      }
      return { main: output };
    }

    case 'ai.safety': {
      const textRaw = configValue(state, 'text') ?? '';
      const bannedRaw = configValue(state, 'bannedWords') ?? '';
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const text = resolveText(textRaw, ctx);
        const banned = resolveText(bannedRaw, ctx)
          .split(',')
          .map((word) => word.trim())
          .filter(Boolean);
        const flags: string[] = [];
        let redacted = text;
        if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(redacted)) {
          flags.push('email');
          redacted = redacted.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]');
        }
        const cardRe = /\b(?:\d[ -]?){12,18}\d\b/g;
        const cardMatches = redacted.match(cardRe) ?? [];
        const cardHits = cardMatches.filter((match) => {
          const digits = match.replace(/\D/g, '').length;
          return digits >= 13 && digits <= 19;
        });
        if (cardHits.length > 0) {
          flags.push('card number');
          redacted = redacted.replace(cardRe, (match) => {
            const digits = match.replace(/\D/g, '').length;
            return digits >= 13 && digits <= 19 ? '[card]' : match;
          });
        }
        const phoneRe = /(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
        if ((redacted.match(phoneRe) ?? []).length > 0) {
          flags.push('phone number');
          redacted = redacted.replace(phoneRe, '[phone]');
        }
        for (const word of banned) {
          const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const wordRe = new RegExp(`\\b${escaped}\\b`, 'gi');
          if ((redacted.match(wordRe) ?? []).length > 0) {
            const flag = `word: ${word.toLowerCase()}`;
            if (!flags.includes(flag)) flags.push(flag);
            redacted = redacted.replace(wordRe, '[hidden]');
          }
        }
        output.push({ json: { ...item.json, safe: flags.length === 0, flags, redacted } });
      }
      return { main: output };
    }

    case 'ai.extract': {
      const outputKey = outField(state, 'data');
      const settings = aiSettings(state);
      const textRaw = configValue(state, 'text') ?? '';
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const schemaText = resolveText(configValue(state, 'schema') ?? '', ctx);
        const fields = schemaText
          .split(',')
          .map((field) => field.trim())
          .filter(Boolean);
        if (fields.length === 0) throw new Error('Add at least one field to extract.');
        const text = resolveText(textRaw, ctx);
        let data: Record<string, unknown>;
        if (settings.provider === 'demo') {
          data = demoExtract(text, schemaText);
        } else {
          const messages: ChatMessage[] = [
            {
              role: 'system',
              content:
                'You extract structured data from text. Reply with a JSON object only, using exactly the requested keys. Omit keys that are not present. Do not wrap the JSON in markdown.',
            },
            { role: 'user', content: `Requested keys: ${fields.join(', ')}\n\nText:\n${text}` },
          ];
          data = parseAiObject((await callAi(state, settings, messages)).text, 'AI Extract');
        }
        output.push({ json: { ...item.json, [outputKey]: data } });
      }
      return { main: output };
    }

    case 'ai.sentiment': {
      const outputKey = outField(state, 'sentiment');
      const settings = aiSettings(state);
      const textRaw = configValue(state, 'text') ?? '';
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const text = resolveText(textRaw, ctx);
        let result: { sentiment: 'positive' | 'neutral' | 'negative'; score: number; reason: string };
        if (settings.provider === 'demo') {
          result = demoClassifySentiment(text);
        } else {
          const messages: ChatMessage[] = [
            {
              role: 'system',
              content:
                'You read sentiment. Reply with JSON only: {"sentiment": "positive" | "neutral" | "negative", "score": number from -1 to 1, "reason": string}.',
            },
            { role: 'user', content: `Text:\n${text}` },
          ];
          const answer = (await callAi(state, settings, messages)).text;
          const parsed = parseAiObject(answer, 'AI Sentiment');
          const rawLabel = stringifyValue(parsed.sentiment).trim().toLowerCase();
          const rawScore = Number(parsed.score);
          const score = Number.isFinite(rawScore) ? Math.min(1, Math.max(-1, rawScore)) : 0;
          const sentiment: 'positive' | 'neutral' | 'negative' =
            rawLabel === 'positive' || rawLabel === 'negative' || rawLabel === 'neutral'
              ? rawLabel
              : score > 0.15
                ? 'positive'
                : score < -0.15
                  ? 'negative'
                  : 'neutral';
          result = {
            sentiment,
            score: Math.round(score * 100) / 100,
            reason: stringifyValue(parsed.reason).trim() || `Sentiment is ${sentiment}.`,
          };
        }
        output.push({ json: { ...item.json, [outputKey]: result.sentiment, score: result.score, reason: result.reason } });
      }
      return { main: output };
    }

    case 'ai.translate': {
      const outputKey = outField(state, 'translation');
      const settings = aiSettings(state);
      const textRaw = configValue(state, 'text') ?? '';
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const text = resolveText(textRaw, ctx);
        const target = resolveText(configValue(state, 'targetLanguage') ?? 'Spanish', ctx).trim() || 'Spanish';
        let translation: string;
        if (settings.provider === 'demo') {
          translation = `Demo AI can't translate to ${target} yet. Connect Ollama, an OpenAI-compatible provider, or AI Horde. Original text: ${text}`;
        } else {
          const messages: ChatMessage[] = [
            {
              role: 'system',
              content: `You are a translator. Return only the translation into ${target}. Preserve meaning, tone, and formatting.`,
            },
            { role: 'user', content: text },
          ];
          translation = (await callAi(state, settings, messages)).text.trim();
        }
        output.push({ json: { ...item.json, [outputKey]: translation } });
      }
      return { main: output };
    }

    case 'logic.if': {
      const trueItems: Item[] = [];
      const falseItems: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        if (evaluateConditions(state, ctx)) trueItems.push(item);
        else falseItems.push(item);
      }
      return { true: trueItems, false: falseItems };
    }

    case 'logic.filter': {
      const kept: Item[] = [];
      const discarded: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        if (evaluateConditions(state, ctx)) kept.push(item);
        else discarded.push(item);
      }
      return { kept, discarded };
    }

    case 'logic.switch': {
      const outputs: ItemsByHandle = { case1: [], case2: [], case3: [], fallback: [] };
      const valueRaw = configValue(state, 'value') ?? '';
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const value = resolveValue(valueRaw, ctx);
        let routed = false;
        for (const caseId of ['case1', 'case2', 'case3']) {
          const caseValue = resolveValue(configValue(state, caseId) ?? '', ctx);
          if (looseEquals(value, caseValue)) {
            outputs[caseId].push(item);
            routed = true;
            break;
          }
        }
        if (!routed) outputs.fallback.push(item);
      }
      return outputs;
    }

    case 'logic.noop':
      return { main: inputItems };

    case 'logic.chance': {
      const rawPercent = cfgNumber(state, 'percent', 50);
      const percent = Number.isFinite(rawPercent) ? Math.min(100, Math.max(0, rawPercent)) : 50;
      const trueItems: Item[] = [];
      const falseItems: Item[] = [];
      for (const item of inputItems) {
        if (Math.random() * 100 < percent) trueItems.push(item);
        else falseItems.push(item);
      }
      return { true: trueItems, false: falseItems };
    }

    case 'logic.errorCheck': {
      const field = cfgString(state, 'field', 'error').trim() || 'error';
      const errorItems: Item[] = [];
      const okItems: Item[] = [];
      for (const item of inputItems) {
        if (isEmptyValue(item.json[field])) okItems.push(item);
        else errorItems.push(item);
      }
      return { error: errorItems, ok: okItems };
    }

    case 'logic.compare': {
      const input1 = inputByHandle.input1 ?? [];
      const input2 = inputByHandle.input2 ?? [];
      const key1Raw = cfgString(state, 'key1', '').trim();
      const key2Raw = cfgString(state, 'key2', '').trim();
      const wholeItem = !key1Raw && !key2Raw;
      const keyText = (value: unknown) =>
        value === undefined || value === null
          ? ''
          : typeof value === 'object'
            ? JSON.stringify(value)
            : String(value).trim();
      const keyOf = (item: Item, index: number, raw: string) => {
        if (wholeItem) return keyText(item.json);
        return keyText(resolveValue(raw, ctxFor(state, item, index)));
      };
      const useKey1 = key1Raw || key2Raw;
      const useKey2 = key2Raw || key1Raw;
      const secondKeys = new Set(input2.map((item, index) => keyOf(item, index, useKey2)));
      const firstKeys = new Set<string>();
      const onlyInFirst: Item[] = [];
      const same: Item[] = [];
      input1.forEach((item, index) => {
        const key = keyOf(item, index, useKey1);
        firstKeys.add(key);
        if (secondKeys.has(key)) same.push(item);
        else onlyInFirst.push(item);
      });
      const onlyInSecond = input2.filter(
        (item, index) => !firstKeys.has(keyOf(item, index, useKey2)),
      );
      return { onlyInFirst, onlyInSecond, same };
    }

    case 'logic.waitUntil': {
      const untilRaw = configValue(state, 'until') ?? '';
      const item = inputItems[0] ?? { json: {} };
      const text = resolveText(untilRaw, ctxFor(state, item, 0)).trim();
      if (!text) {
        throw new Error('Wait Until needs a date and time. Type one in "Wait until" or pass a field.');
      }
      const target = Date.parse(text);
      if (Number.isNaN(target)) {
        throw new Error(
          `Wait Until could not read a time from "${text}". Use a date like 2027-01-01T09:00:00Z.`,
        );
      }
      const rawMax = cfgNumber(state, 'maxSeconds', 60);
      const maxSeconds = Number.isFinite(rawMax) ? Math.min(300, Math.max(0, rawMax)) : 60;
      const ms = target - Date.now();
      if (ms > maxSeconds * 1000) {
        throw new Error(
          `Wait Until target is about ${Math.ceil(ms / 1000)} seconds away. The longest wait is ${maxSeconds} seconds.`,
        );
      }
      if (ms > 0) {
        const wait = state.options.sleep ?? sleepReal;
        await wait(ms);
      }
      return { main: inputItems };
    }

    case 'logic.lookup': {
      const table = parseJsonValue(configValue(state, 'table'), 'Lookup table');
      if (!isPlainObject(table)) {
        throw new Error('Lookup Table needs a JSON object like {"US": "United States"}.');
      }
      const ignoreCase = cfgBool(state, 'ignoreCase', true);
      const outputKey = outField(state, 'label');
      const valueRaw = configValue(state, 'value') ?? '';
      const lookup = new Map<string, unknown>();
      for (const [key, mapped] of Object.entries(table)) {
        const clean = lookupText(key);
        lookup.set(ignoreCase ? clean.toLowerCase() : clean, mapped);
      }
      const matched: Item[] = [];
      const missing: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const key = lookupText(resolveValue(valueRaw, ctxFor(state, item, i)));
        const index = ignoreCase ? key.toLowerCase() : key;
        if (lookup.has(index)) matched.push({ json: { ...item.json, [outputKey]: lookup.get(index) } });
        else missing.push(item);
      }
      return { matched, missing };
    }

    case 'logic.timeWindow': {
      const zone = timeWindowZone(cfgString(state, 'timezone', ''), state.workflow.settings?.timezone);
      const startMin = parseClockMinutes(cfgString(state, 'start', '09:00'), 0, 'start time');
      const endMin = parseClockMinutes(cfgString(state, 'end', '17:00'), 24 * 60, 'end time');
      const days = parseWindowDays(cfgString(state, 'weekdays', 'Mon,Tue,Wed,Thu,Fri'));
      const timeRaw = configValue(state, 'time') ?? '{{ $now }}';
      const inside: Item[] = [];
      const outside: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const text = resolveText(timeRaw, ctxFor(state, item, i)).trim();
        const ms = Date.parse(text);
        if (!text || Number.isNaN(ms)) {
          throw new Error(
            `Time Window could not read "${text || '(empty)'}" as a time. Use a date like 2027-01-01T09:00:00Z.`,
          );
        }
        const clock = wallClockAt(ms, zone);
        const inClock =
          startMin === endMin
            ? true
            : startMin < endMin
              ? clock.minutes >= startMin && clock.minutes < endMin
              : clock.minutes >= startMin || clock.minutes < endMin;
        const inDay = days === null || days.has(clock.day);
        if (inClock && inDay) inside.push(item);
        else outside.push(item);
      }
      return { inside, outside };
    }

    case 'logic.topPerGroup': {
      const groupRaw = cfgString(state, 'groupBy', '').trim();
      const sortRaw = cfgString(state, 'sortBy', '');
      const descending = cfgString(state, 'order', 'desc') !== 'asc';
      const rawMax = cfgNumber(state, 'max', 1);
      const max = rawMax <= 0 ? 0 : Math.floor(rawMax);
      if (max === 0) return { main: [] };
      const groups = new Map<string, { index: number; key: unknown }[]>();
      for (let i = 0; i < inputItems.length; i += 1) {
        const ctx = ctxFor(state, inputItems[i], i);
        const groupKey = groupRaw ? lookupText(resolveValue(groupRaw, ctx)) : '';
        const bucket = groups.get(groupKey) ?? [];
        bucket.push({ index: i, key: resolveValue(sortRaw, ctx) });
        groups.set(groupKey, bucket);
      }
      const keep = new Set<number>();
      for (const bucket of groups.values()) {
        bucket.sort((a, b) => {
          const an = toFiniteNumber(a.key);
          const bn = toFiniteNumber(b.key);
          let cmp: number;
          if (an !== null && bn !== null) cmp = an - bn;
          else {
            const as = a.key === undefined || a.key === null ? '' : stringifyValue(a.key);
            const bs = b.key === undefined || b.key === null ? '' : stringifyValue(b.key);
            cmp = as.localeCompare(bs, undefined, { numeric: true, sensitivity: 'base' });
          }
          if (cmp !== 0) return descending ? -cmp : cmp;
          return a.index - b.index;
        });
        for (const entry of bucket.slice(0, max)) keep.add(entry.index);
      }
      return { main: inputItems.filter((_, index) => keep.has(index)) };
    }

    case 'logic.firstValue': {
      const outputKey = outField(state, 'value');
      const sources = [
        configValue(state, 'first') ?? '',
        configValue(state, 'second') ?? '',
        configValue(state, 'third') ?? '',
      ];
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        let picked: unknown;
        for (const source of sources) {
          const value = resolveValue(source, ctx);
          if (!isEmptyValue(value)) {
            picked = value;
            break;
          }
        }
        output.push({ json: { ...item.json, [outputKey]: picked === undefined ? null : picked } });
      }
      return { main: output };
    }

    case 'logic.pick': {
      const count = configValue(state, 'count') ?? 1;
      const unique = cfgBool(state, 'unique', true);
      const seed = configValue(state, 'seed') ?? '';
      const picked = pickItems(inputItems, { count, unique, seed });
      return { main: picked.map((item) => ({ json: { ...item.json } })) };
    }

    case 'core.set': {
      const includeOther = cfgBool(state, 'includeOtherFields', true);
      let rawFields: unknown = configValue(state, 'fields');
      if (typeof rawFields === 'string') {
        try {
          rawFields = JSON.parse(rawFields);
        } catch {
          rawFields = [];
        }
      }
      const fields = normalizeKv(rawFields);
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const json: Record<string, unknown> = includeOther ? { ...item.json } : {};
        for (const field of fields) {
          const name = field.name.trim();
          if (!name) continue;
          const value = resolveValue(field.value, ctx);
          json[name] = value === undefined ? null : value;
        }
        output.push({ json });
      }
      return { main: output };
    }

    case 'core.webReader': {
      const urlRaw = cfgString(state, 'url', '');
      const maxChars = Math.min(100000, Math.max(1000, Math.trunc(cfgNumber(state, 'maxChars', 20000))));
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const urlText = resolveText(urlRaw, ctx).trim();
        if (!urlText) throw new Error('Read Web Page needs a page URL.');
        if (!/^https?:\/\//i.test(urlText)) {
          throw new Error(
            `Read Web Page needs a URL that starts with http:// or https:// (got "${redactUrl(urlText)}").`,
          );
        }
        let url: URL;
        try {
          url = new URL(urlText);
        } catch {
          throw new Error(`Read Web Page URL is not valid: "${redactUrl(urlText)}".`);
        }
        let result: OutboundFetchResult;
        try {
          result = await fetchOutboundText(
            state.fetchImpl,
            url.toString(),
            {
              method: 'GET',
              headers: {
                Accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.5',
                'User-Agent': 'Terressamation-WebReader/1.0',
              },
            },
            {
              timeoutMs: 30_000,
              timeoutMessage: `Read Web Page timed out after 30s for ${url.host}.`,
              maxBytes: 2 * 1024 * 1024,
            },
          );
        } catch (err) {
          rethrowIfWorkflowTimedOut(state);
          if (err instanceof OutboundError) {
            if (err.kind === 'timeout' || err.kind === 'blocked' || err.kind === 'too_large') {
              throw new Error(err.message);
            }
            throw new Error(`Read Web Page failed for ${url.host}: ${err.message}`);
          }
          throw new Error(`Read Web Page failed for ${url.host}: ${errorToMessage(err)}`);
        }
        if (!result.ok) {
          const statusText = result.statusText ? ` ${result.statusText}` : '';
          throw new Error(
            `Read Web Page got HTTP ${result.status}${statusText} from ${url.host}. Check that the page is public.`,
          );
        }
        const contentType = (result.headers?.get?.('content-type') ?? '').toLowerCase();
        const rawText = result.text ?? '';
        const looksHtml = contentType.includes('html') || /<!doctype html|<html[\s>]/i.test(rawText.slice(0, 2000));
        let title = '';
        let pageText = '';
        let links: Array<{ text: string; href: string }> = [];
        if (looksHtml) {
          try {
            title = extractHtmlTitle(rawText);
            pageText = htmlToText(rawText);
            links = extractHtmlLinks(rawText).slice(0, 100);
          } catch {
            pageText = rawText.replace(/\s+/g, ' ').trim();
          }
        } else {
          pageText = rawText.trim();
        }
        if (pageText.length > maxChars) pageText = `${pageText.slice(0, maxChars).trimEnd()}…`;
        output.push({
          json: {
            ...item.json,
            url: url.toString(),
            title,
            text: pageText,
            links,
            statusCode: result.status,
          },
        });
      }
      return { main: output };
    }

    case 'core.template': {
      const templateRaw = configValue(state, 'template') ?? '';
      const outputKey = outField(state, 'text');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const text = resolveText(templateRaw, ctxFor(state, item, i));
        output.push({ json: { ...item.json, [outputKey]: text } });
      }
      return { main: output };
    }

    case 'core.http':
      return { main: await executeHttp(state) };

    case 'core.code':
      return { main: await executeCode(state) };

    case 'core.graphql':
      return { main: await executeGraphql(state) };

    case 'core.markdown': {
      const mode = cfgString(state, 'mode', 'markdownToHtml');
      if (mode !== 'markdownToHtml' && mode !== 'htmlToMarkdown') {
        throw new Error(`Unknown Markdown mode "${mode}". Use markdownToHtml or htmlToMarkdown.`);
      }
      const rawText = configValue(state, 'text') ?? '';
      const outputKey = outField(state, 'output');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const text = resolveText(rawText, ctxFor(state, item, i));
        const converted = mode === 'markdownToHtml' ? markdownToHtml(text) : htmlToMarkdown(text);
        output.push({
          json: {
            ...item.json,
            [outputKey]: converted,
            format: mode === 'markdownToHtml' ? 'html' : 'markdown',
          },
        });
      }
      return { main: output };
    }

    case 'core.xml': {
      const operation = cfgString(state, 'operation', 'parse');
      if (operation !== 'parse' && operation !== 'build') {
        throw new Error(`Unknown XML operation "${operation}". Use parse or build.`);
      }
      const valueRaw = configValue(state, 'value') ?? '';
      const rootRaw = configValue(state, 'rootName') ?? 'root';
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        let result: unknown;
        if (operation === 'parse') {
          const resolved = resolveValue(valueRaw, ctx);
          if (typeof resolved !== 'string') {
            throw new Error('XML parse needs a text value.');
          }
          const parsed = parseXml(resolved);
          if (!parsed.ok) throw new Error(`XML parse failed: ${parsed.error}`);
          result = parsed.value;
        } else {
          let resolved = resolveValue(valueRaw, ctx);
          if (typeof resolved === 'string') {
            const trimmed = resolved.trim();
            if (!trimmed) throw new Error('XML build needs a JSON value.');
            try {
              resolved = JSON.parse(trimmed);
            } catch (err) {
              throw new Error(`XML build input is not valid JSON: ${errorToMessage(err)}`);
            }
          }
          const rootName = resolveText(rootRaw, ctx).trim() || 'root';
          const built = buildXml(rootName, resolved);
          if (!built.ok) throw new Error(`XML build failed: ${built.error}`);
          result = built.value;
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.html': {
      const operation = cfgString(state, 'operation', 'text');
      if (operation !== 'text' && operation !== 'title' && operation !== 'links') {
        throw new Error(`Unknown HTML operation "${operation}". Use text, title, or links.`);
      }
      const valueRaw = configValue(state, 'value') ?? '';
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const resolved = resolveValue(valueRaw, ctx);
        const html =
          typeof resolved === 'string'
            ? resolved
            : resolved === undefined || resolved === null
              ? ''
              : typeof resolved === 'object'
                ? JSON.stringify(resolved)
                : String(resolved);
        let result: unknown;
        if (operation === 'text') result = htmlToText(html);
        else if (operation === 'title') result = extractHtmlTitle(html);
        else result = extractHtmlLinks(html);
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }


    case 'core.base64': {
      const operation = cfgString(state, 'operation', 'encode');
      const format = cfgString(state, 'format', 'text');
      const urlSafe = cfgBool(state, 'urlSafe', false);
      const valueRaw = configValue(state, 'value') ?? '';
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const resolved = resolveValue(valueRaw, ctx);
        let result: unknown;
        if (operation === 'encode') {
          result = format === 'json' ? encodeBase64Json(resolved, urlSafe) : encodeBase64(resolveText(valueRaw, ctx), urlSafe);
        } else if (operation === 'decode') {
          const text = resolveText(valueRaw, ctx);
          result = format === 'json' ? decodeBase64Json(text, urlSafe) : decodeBase64(text, urlSafe);
        } else {
          throw new Error(`Unknown Base64 operation "${operation}". Use encode or decode.`);
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.jwt': {
      const operation = cfgString(state, 'operation', 'sign');
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const secret = resolveText(configValue(state, 'secret') ?? '', ctx);
        let result: unknown;
        if (operation === 'sign') {
          const payload = parseJwtJson(resolveText(configValue(state, 'payload') ?? '{}', ctx), 'JWT payload');
          const expires = cfgNumber(state, 'expiresInSeconds', 3600);
          result = await signJwt(payload, secret, { expiresInSeconds: expires, nowSeconds: Math.floor(state.runDate.getTime() / 1000) });
        } else if (operation === 'verify') {
          const token = resolveText(configValue(state, 'token') ?? '', ctx);
          result = await verifyJwt(token, secret, Math.floor(state.runDate.getTime() / 1000));
        } else {
          throw new Error(`Unknown JWT operation "${operation}". Use sign or verify.`);
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.url': {
      const operation = cfgString(state, 'operation', 'parse');
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        let result: unknown;
        if (operation === 'parse') {
          result = parseUrlParts(resolveText(configValue(state, 'value') ?? '', ctx));
        } else if (operation === 'build') {
          const query = parseJsonValue(resolveValue(configValue(state, 'query') ?? '{}', ctx), 'Query parameters');
          result = buildUrl(resolveText(configValue(state, 'value') ?? '', ctx), query);
        } else {
          throw new Error(`Unknown URL operation "${operation}". Use parse or build.`);
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.text': {
      const operation = cfgString(state, 'operation', 'upper');
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const result = transformText(operation, resolveValue(configValue(state, 'value') ?? '', ctx), {
          find: resolveText(configValue(state, 'find') ?? '', ctx),
          replace: resolveText(configValue(state, 'replace') ?? '', ctx),
          separator: resolveText(configValue(state, 'separator') ?? '\n', ctx),
          caseSensitive: cfgBool(state, 'caseSensitive', true),
          prefix: resolveText(configValue(state, 'prefix') ?? '', ctx),
          suffix: resolveText(configValue(state, 'suffix') ?? '', ctx),
        });
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.regex': {
      const operation = cfgString(state, 'operation', 'test');
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const text = resolveText(configValue(state, 'value') ?? '', ctx);
        const pattern = resolveText(configValue(state, 'pattern') ?? '', ctx);
        const flags = resolveText(configValue(state, 'flags') ?? '', ctx);
        const group = cfgNumber(state, 'group', 0);
        let result: unknown;
        if (operation === 'test') result = regexTest(text, pattern, flags);
        else if (operation === 'match') result = regexMatch(text, pattern, flags, group);
        else if (operation === 'extract') result = regexExtractAll(text, pattern, flags, group);
        else if (operation === 'groups') {
          const re = regexExtractAll(text, pattern, flags, 0);
          const regex = new RegExp(pattern, flags.includes('g') ? flags : `${flags}g`);
          const groups: string[][] = [];
          let match: RegExpExecArray | null;
          let guard = 0;
          while ((match = regex.exec(text)) !== null && guard < 10000) {
            guard += 1;
            groups.push(match.slice(1).map((entry) => entry ?? ''));
            if (match[0].length === 0) regex.lastIndex += 1;
          }
          result = groups.length ? groups : re.map(() => []);
        } else if (operation === 'replace') {
          result = regexReplace(text, pattern, resolveText(configValue(state, 'replace') ?? '', ctx), flags);
        } else {
          throw new Error(`Unknown Regex operation "${operation}". Use test, match, extract, groups, or replace.`);
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.number': {
      const operation = cfgString(state, 'operation', 'sum');
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const result = computeNumbers(operation, resolveValue(configValue(state, 'value') ?? '', ctx), {
          decimals: cfgNumber(state, 'decimals', 0),
        });
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.list': {
      const operation = cfgString(state, 'operation', 'first');
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const endRaw = configValue(state, 'end');
        const end = endRaw === undefined || endRaw === null || endRaw === '' || endRaw === 0 ? undefined : cfgNumber(state, 'end', 0);
        const result = applyListOperation(operation, resolveValue(configValue(state, 'value') ?? '', ctx), {
          start: cfgNumber(state, 'start', 0),
          end,
          size: cfgNumber(state, 'size', 2),
          separator: resolveText(configValue(state, 'separator') ?? ', ', ctx),
        });
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.htmlTable': {
      const valueRaw = configValue(state, 'value') ?? '';
      const tableIndex = cfgNumber(state, 'tableIndex', 0);
      const rows: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const ctx = ctxFor(state, inputItems[i], i);
        const parsed = htmlTableToItems(resolveText(valueRaw, ctx), tableIndex);
        for (const row of parsed) rows.push({ json: row });
      }
      return { main: rows };
    }

    case 'core.textTable': {
      const operation = cfgString(state, 'operation', 'parse');
      const outputKey = outField(state, 'data');
      const delimiter = resolveText(configValue(state, 'delimiter') ?? ',', ctxFor(state, inputItems[0] ?? { json: {} }, 0)) || ',';
      if (operation === 'parse') {
        const rows: Item[] = [];
        for (let i = 0; i < inputItems.length; i += 1) {
          const ctx = ctxFor(state, inputItems[i], i);
          const parsed = textToItems(resolveText(configValue(state, 'value') ?? '', ctx), {
            delimiter,
            hasHeader: cfgBool(state, 'hasHeader', true),
            columns: resolveText(configValue(state, 'columns') ?? '', ctx),
          });
          for (const row of parsed) rows.push({ json: row });
        }
        return { main: rows };
      }
      if (operation === 'stringify') {
        const columnsText = resolveText(configValue(state, 'columns') ?? '', ctxFor(state, inputItems[0] ?? { json: {} }, 0));
        const text = itemsToText(
          inputItems.map((item) => item.json),
          { delimiter, columns: columnsText.split(',').map((name) => name.trim()).filter(Boolean) },
        );
        return { main: inputItems.length ? [{ json: { ...inputItems[0].json, [outputKey]: text } }] : [] };
      }
      throw new Error(`Unknown Delimited Text operation "${operation}". Use parse or stringify.`);
    }

    case 'core.file': {
      const operation = cfgString(state, 'operation', 'read');
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      const dataDir = state.options.dataDir;
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const filePath = resolveText(configValue(state, 'path') ?? '', ctx);
        let result: unknown;
        if (operation === 'read') {
          result = await readDataFile(dataDir, filePath);
        } else if (operation === 'write') {
          result = await writeDataFile(dataDir, filePath, resolveText(configValue(state, 'content') ?? '', ctx));
        } else if (operation === 'list') {
          result = await listDataFiles(dataDir, filePath);
        } else {
          throw new Error(`Unknown File operation "${operation}". Use read, write, or list.`);
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.gzip': {
      const operation = cfgString(state, 'operation', 'gzip');
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const value = resolveText(configValue(state, 'value') ?? '', ctx);
        let result: unknown;
        if (operation === 'gzip') result = await gzipText(value);
        else if (operation === 'gunzip') result = await gunzipText(value);
        else throw new Error(`Unknown Compression operation "${operation}". Use gzip or gunzip.`);
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.rss': {
      const valueRaw = configValue(state, 'value') ?? '';
      const maxItems = Math.max(1, Math.min(200, Math.trunc(cfgNumber(state, 'maxItems', 50))));
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const ctx = ctxFor(state, inputItems[i], i);
        const feed = parseFeed(resolveText(valueRaw, ctx));
        for (const entry of feed.items.slice(0, maxItems)) {
          output.push({ json: { ...entry, feedTitle: feed.title, feedLink: feed.link, feedFormat: feed.format } });
        }
      }
      return { main: output };
    }

    case 'core.mask': {
      const operation = cfgString(state, 'operation', 'maskText');
      const outputKey = outField(state, 'masked');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        if (operation === 'maskText') {
          const text = resolveText(configValue(state, 'text') ?? '', ctx);
          const masked = maskText(text, cfgString(state, 'patterns', 'all'));
          output.push({ json: { ...item.json, [outputKey]: masked } });
        } else if (operation === 'maskFields') {
          const fields = resolveText(configValue(state, 'fields') ?? '', ctx);
          output.push({ json: maskItemFields(item.json, fields, cfgNumber(state, 'keepLast', 4)) });
        } else {
          throw new Error(`Unknown Mask Data operation "${operation}". Use maskText or maskFields.`);
        }
      }
      return { main: output };
    }

    case 'core.jsonSchema': {
      const outputKey = outField(state, 'validation');
      const failOnInvalid = cfgBool(state, 'failOnInvalid', false);
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const schema = parseJsonSchema(resolveValue(configValue(state, 'schema') ?? '', ctx));
        const value = prepareJsonSchemaValue(resolveValue(configValue(state, 'value') ?? '', ctx));
        const result = validateJsonSchema(value, schema);
        if (failOnInvalid && !result.valid) {
          const detail = result.errors
            .slice(0, 3)
            .map((entry) => `${entry.path || '/'} ${entry.message}`)
            .join('; ');
          throw new Error(`JSON Schema check failed for item ${i + 1}: ${detail || 'Value is invalid.'}`);
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.diff': {
      const outputKey = outField(state, 'diff');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const left = resolveValue(configValue(state, 'left') ?? '', ctx);
        const right = resolveValue(configValue(state, 'right') ?? '', ctx);
        const result = diffText(left, right);
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.yaml': {
      const operation = cfgString(state, 'operation', 'yamlToJson');
      const outputKey = outField(state, 'data');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const raw = configValue(state, 'value') ?? '';
        let result: unknown;
        if (operation === 'yamlToJson') {
          result = parseYaml(resolveText(raw, ctx));
        } else if (operation === 'jsonToYaml') {
          const resolved = resolveValue(raw, ctx);
          if (resolved === undefined) {
            throw new Error('JSON to YAML needs a value. Add JSON text or an expression that returns one.');
          }
          let value: unknown = resolved;
          if (typeof value === 'string') {
            const trimmed = value.trim();
            if (!trimmed) {
              throw new Error('JSON to YAML needs JSON text or an expression that returns a value.');
            }
            try {
              value = JSON.parse(trimmed);
            } catch (err) {
              throw new Error(`JSON to YAML input is not valid JSON: ${errorToMessage(err)}`);
            }
          }
          result = buildYaml(value);
        } else {
          throw new Error(`Unknown YAML operation "${operation}". Use yamlToJson or jsonToYaml.`);
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.jsonl': {
      const operation = cfgString(state, 'operation', 'parse');
      const outputKey = outField(state, 'data');
      if (operation === 'parse') {
        const rows: Item[] = [];
        for (let i = 0; i < inputItems.length; i += 1) {
          const item = inputItems[i];
          const ctx = ctxFor(state, item, i);
          const values = parseJsonLines(resolveText(configValue(state, 'value') ?? '', ctx));
          for (const value of values) {
            rows.push({ json: isPlainObject(value) ? value : { value } });
          }
        }
        return { main: rows };
      }
      if (operation === 'stringify') {
        const text = stringifyJsonLines(inputItems.map((item) => item.json));
        return { main: [{ json: { [outputKey]: text } }] };
      }
      throw new Error(`Unknown JSON Lines operation "${operation}". Use parse or stringify.`);
    }

    case 'core.stopError': {
      const raw = configValue(state, 'message');
      const item = inputItems[0] ?? { json: {} };
      const rendered = raw === undefined || raw === null ? '' : resolveText(raw, ctxFor(state, item, 0)).trim();
      throw new Error(rendered || 'Workflow stopped by Stop and Error node.');
    }

    case 'core.note':
      // Sticky notes are canvas annotations. They are filtered out before the run loop.
      return { main: [] };

    case 'core.merge': {
      const input1 = inputByHandle.input1 ?? [];
      const input2 = inputByHandle.input2 ?? [];
      const mode = cfgString(state, 'mode', 'append');
      if (mode === 'append') return { main: [...input1, ...input2] };
      if (mode === 'combineByPosition') {
        const output: Item[] = [];
        const length = Math.max(input1.length, input2.length);
        for (let i = 0; i < length; i += 1) {
          const left = input1[i]?.json ?? {};
          const right = input2[i]?.json ?? {};
          output.push({ json: { ...left, ...right } });
        }
        return { main: output };
      }
      if (mode === 'combineByKey') {
        const key1Raw = cfgString(state, 'key1', '{{ $json.id }}');
        const key2Raw = cfgString(state, 'key2', '{{ $json.id }}');
        const keyText = (value: unknown) =>
          value === undefined || value === null
            ? ''
            : typeof value === 'object'
              ? JSON.stringify(value)
              : String(value).trim();
        const rightByKey = new Map<string, Item[]>();
        input2.forEach((item, index) => {
          const key = keyText(resolveValue(key2Raw, ctxFor(state, item, index)));
          rightByKey.set(key, [...(rightByKey.get(key) ?? []), item]);
        });
        const used = new Set<Item>();
        const output: Item[] = [];
        input1.forEach((item, index) => {
          const key = keyText(resolveValue(key1Raw, ctxFor(state, item, index)));
          const match = (rightByKey.get(key) ?? []).find((candidate) => !used.has(candidate));
          if (match) {
            used.add(match);
            output.push({ json: { ...item.json, ...match.json } });
          } else {
            output.push({ json: { ...item.json } });
          }
        });
        for (const item of input2) {
          if (!used.has(item)) output.push({ json: { ...item.json } });
        }
        return { main: output };
      }
      throw new Error(`Unknown Merge mode "${mode}". Use append, combineByPosition, or combineByKey.`);
    }

    case 'core.wait': {
      const seconds = Math.min(60, Math.max(0, cfgNumber(state, 'seconds', 1)));
      if (seconds > 0) {
        const wait = state.options.sleep ?? sleepReal;
        await wait(Math.round(seconds * 1000));
      }
      return { main: inputItems };
    }

    case 'core.splitOut': {
      const fieldRaw = configValue(state, 'field') ?? '';
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const value = resolveValue(fieldRaw, ctx);
        if (!Array.isArray(value)) {
          throw new Error(
            `Split Out expected an array from "${stringifyValue(fieldRaw)}" but got ${typeName(value)}.`,
          );
        }
        for (const entry of value) {
          output.push({ json: isPlainObject(entry) ? { ...entry } : { value: entry } });
        }
      }
      return { main: output };
    }

    case 'core.aggregate': {
      const mode = cfgString(state, 'mode', 'collect');
      const outputKey = cfgString(state, 'outputField', 'items').trim() || 'items';
      if (mode === 'collect') {
        return { main: [{ json: { [outputKey]: inputItems.map((item) => item.json) } }] };
      }
      if (mode === 'count') {
        return { main: [{ json: { [outputKey]: inputItems.length } }] };
      }
      if (mode === 'sum') {
        const expr = configValue(state, 'valueExpression') ?? '{{ $json.value }}';
        let total = 0;
        for (let i = 0; i < inputItems.length; i += 1) {
          const value = resolveValue(expr, ctxFor(state, inputItems[i], i));
          const n = typeof value === 'number' ? value : toFiniteNumber(value);
          if (n !== null && Number.isFinite(n)) total += n;
        }
        total = Math.round(total * 1e10) / 1e10;
        return { main: [{ json: { [outputKey]: total } }] };
      }
      if (mode === 'join') {
        const expr = configValue(state, 'valueExpression') ?? '{{ $json.value }}';
        const separator = cfgString(state, 'separator', ', ');
        const values = inputItems.map((item, i) => {
          const value = resolveValue(expr, ctxFor(state, item, i));
          return value === undefined || value === null ? '' : stringifyValue(value);
        });
        return { main: [{ json: { [outputKey]: values.join(separator) } }] };
      }
      if (mode === 'first') {
        return { main: [{ json: { ...inputItems[0].json } }] };
      }
      throw new Error(`Unknown Aggregate mode "${mode}".`);
    }

    case 'core.limit': {
      const rawMax = cfgNumber(state, 'max', 5);
      const max = rawMax <= 0 ? 0 : Math.floor(rawMax);
      if (max === 0) return { main: [] };
      const fromLast = cfgString(state, 'from', 'first') === 'last';
      return { main: fromLast ? inputItems.slice(-max) : inputItems.slice(0, max) };
    }

    case 'core.sort': {
      const fieldRaw = configValue(state, 'field') ?? '';
      const descending = cfgString(state, 'order', 'desc') !== 'asc';
      const keyed = inputItems.map((item, index) => ({
        item,
        index,
        key: resolveValue(fieldRaw, ctxFor(state, item, index)),
      }));
      keyed.sort((a, b) => {
        const an = toFiniteNumber(a.key);
        const bn = toFiniteNumber(b.key);
        let cmp: number;
        if (an !== null && bn !== null) cmp = an - bn;
        else {
          const as = a.key === undefined || a.key === null ? '' : stringifyValue(a.key);
          const bs = b.key === undefined || b.key === null ? '' : stringifyValue(b.key);
          cmp = as.localeCompare(bs, undefined, { numeric: true, sensitivity: 'base' });
        }
        if (cmp === 0) cmp = a.index - b.index;
        return descending ? -cmp : cmp;
      });
      return { main: keyed.map((entry) => entry.item) };
    }

    case 'core.dedupe': {
      const fieldRaw = configValue(state, 'field') ?? '';
      const seen = new Set<string>();
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const value = resolveValue(fieldRaw, ctxFor(state, item, i));
        const key =
          value === undefined
            ? 'undefined'
            : typeof value === 'object' && value !== null
              ? safeJson(value)
              : `${typeof value}:${String(value)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        output.push(item);
      }
      return { main: output };
    }

    case 'core.json': {
      const mode = cfgString(state, 'mode', 'parse') === 'stringify' ? 'stringify' : 'parse';
      const outputKey = outField(state, 'data');
      const valueRaw = configValue(state, 'value') ?? '';
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const value = resolveValue(valueRaw, ctx);
        let result: unknown;
        if (mode === 'parse') {
          if (typeof value === 'string') {
            try {
              result = JSON.parse(value.trim() || 'null');
            } catch (err) {
              throw new Error(`JSON parse failed: ${errorToMessage(err)}`);
            }
          } else {
            result = value;
          }
        } else {
          result = JSON.stringify(value === undefined ? null : value);
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.dateTime': {
      const operation = cfgString(state, 'operation', 'format');
      const outputKey = outField(state, 'date');
      const formatSpec = cfgString(state, 'format', 'YYYY-MM-DD HH:mm');
      const valueRaw = configValue(state, 'value') ?? '{{ $now }}';
      const amount = cfgNumber(state, 'amount', 1);
      const unit = cfgString(state, 'unit', 'days');
      const unitMs: Record<string, number> = {
        minutes: 60_000,
        hours: 3_600_000,
        days: 86_400_000,
        weeks: 604_800_000,
      };
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        let result: string;
        if (operation === 'now') {
          result = state.runDate.toISOString();
        } else {
          const raw = resolveText(valueRaw, ctx).trim();
          const date = new Date(raw);
          if (!raw || Number.isNaN(date.getTime())) {
            throw new Error(`Date & Time could not read "${raw || '(empty)'}" as a date.`);
          }
          if (operation === 'add') {
            const step = unitMs[unit];
            if (!step) throw new Error(`Date & Time unit "${unit}" is not supported.`);
            result = new Date(date.getTime() + amount * step).toISOString();
          } else if (operation === 'format') {
            if (!formatSpec.trim()) result = date.toISOString();
            else {
              result = formatDateTimeTokens(date, formatSpec, {
                locale: state.workflow.settings?.locale,
                timezone: state.workflow.settings?.timezone,
              });
            }
          } else {
            throw new Error(`Unknown Date & Time operation "${operation}".`);
          }
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.units': {
      const preset = cfgString(state, 'preset', 'cups-to-ml');
      const decimals = cfgNumber(state, 'decimals', 2);
      const valueRaw = configValue(state, 'value') ?? '';
      const outputKey = outField(state, 'result');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const converted = convertUnit(preset, resolveValue(valueRaw, ctxFor(state, item, i)), decimals);
        // Write the unit first so an outputField named "unit" keeps the converted number.
        output.push({ json: { ...item.json, unit: converted.toUnit, [outputKey]: converted.result } });
      }
      return { main: output };
    }

    case 'core.dateDiff': {
      const fromRaw = configValue(state, 'from') ?? '{{ $now }}';
      const toRaw = configValue(state, 'to') ?? '';
      const explicitZone = cfgString(state, 'timezone', '').trim();
      const workflowZoneRaw = state.workflow.settings?.timezone;
      const workflowZone =
        typeof workflowZoneRaw === 'string' && workflowZoneRaw.trim() && isValidTimeZone(workflowZoneRaw.trim())
          ? workflowZoneRaw.trim()
          : '';
      const zone = explicitZone || workflowZone;
      const outputKey = outField(state, 'difference');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const diff = dateDifference(resolveValue(fromRaw, ctx), resolveValue(toRaw, ctx), zone);
        output.push({ json: { ...item.json, [outputKey]: diff } });
      }
      return { main: output };
    }

    case 'core.timeZone': {
      const valueRaw = configValue(state, 'value') ?? '';
      const fromZoneRaw = configValue(state, 'fromZone') ?? '';
      const toZoneRaw = configValue(state, 'toZone') ?? '';
      const formatRaw = configValue(state, 'format') ?? 'YYYY-MM-DD HH:mm';
      const outputKey = outField(state, 'localTime');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const converted = convertTimeZone(
          resolveValue(valueRaw, ctx),
          resolveText(fromZoneRaw, ctx),
          resolveText(toZoneRaw, ctx),
          resolveText(formatRaw, ctx),
        );
        output.push({ json: { ...item.json, [outputKey]: converted } });
      }
      return { main: output };
    }

    case 'core.extractInfo': {
      const kind = cfgString(state, 'find', 'emails');
      const textRaw = configValue(state, 'text') ?? '';
      const outputKey = outField(state, 'found');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const found = extractDetails(kind, resolveValue(textRaw, ctxFor(state, item, i)));
        output.push({ json: { ...item.json, [outputKey]: found } });
      }
      return { main: output };
    }

    case 'core.priceCalc': {
      const amountRaw = configValue(state, 'amount') ?? '';
      const discountPercent = configValue(state, 'discountPercent') ?? 0;
      const taxPercent = configValue(state, 'taxPercent') ?? 0;
      const tipPercent = configValue(state, 'tipPercent') ?? 0;
      const people = configValue(state, 'people') ?? 1;
      const outputKey = outField(state, 'price');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const price = computePrice(resolveValue(amountRaw, ctxFor(state, item, i)), {
          discountPercent,
          taxPercent,
          tipPercent,
          people,
        });
        output.push({ json: { ...item.json, [outputKey]: price } });
      }
      return { main: output };
    }

    case 'core.recipeScale': {
      const ingredientsRaw = configValue(state, 'ingredients') ?? '';
      const fromServings = configValue(state, 'fromServings') ?? 4;
      const toServings = configValue(state, 'toServings') ?? 6;
      const outputKey = outField(state, 'ingredients');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const scaled = scaleRecipe(resolveValue(ingredientsRaw, ctxFor(state, item, i)), fromServings, toServings);
        output.push({ json: { ...item.json, [outputKey]: scaled } });
      }
      return { main: output };
    }

    case 'core.cleanText': {
      const operation = cfgString(state, 'operation', 'tidy');
      const textRaw = configValue(state, 'text') ?? '';
      const outputKey = outField(state, 'cleaned');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const cleaned = cleanText(operation, resolveValue(textRaw, ctxFor(state, item, i)));
        output.push({ json: { ...item.json, [outputKey]: cleaned } });
      }
      return { main: output };
    }

    case 'core.textStats': {
      const textRaw = configValue(state, 'text') ?? '';
      const outputKey = outField(state, 'stats');
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const stats = textStats(resolveValue(textRaw, ctxFor(state, item, i)));
        output.push({ json: { ...item.json, [outputKey]: stats } });
      }
      return { main: output };
    }

    case 'core.tally': {
      const fieldRaw = configValue(state, 'field') ?? '';
      const ignoreCase = cfgBool(state, 'ignoreCase', true);
      const max = cfgNumber(state, 'max', 10);
      const values: unknown[] = [];
      const maxValues = 100000;
      for (let i = 0; i < inputItems.length && values.length < maxValues; i += 1) {
        const resolved = resolveValue(fieldRaw, ctxFor(state, inputItems[i], i));
        if (Array.isArray(resolved)) {
          for (const entry of resolved) {
            if (values.length >= maxValues) break;
            values.push(entry);
          }
        } else {
          values.push(resolved);
        }
      }
      return { main: tallyValues(values, { ignoreCase, max }).map((entry) => ({ json: { ...entry } })) };
    }

    case 'core.crypto': {
      const operation = cfgString(state, 'operation', 'hash');
      const algorithm = cfgString(state, 'algorithm', 'sha256').toLowerCase();
      const encoding = cfgString(state, 'encoding', 'hex') === 'base64' ? 'base64' : 'hex';
      const outputKey = outField(state, 'hash');
      const allowed = new Set(['sha256', 'sha512', 'sha1', 'md5']);
      if ((operation === 'hash' || operation === 'hmac') && !allowed.has(algorithm)) {
        throw new Error(`Crypto algorithm "${algorithm}" is not supported. Use sha256, sha512, sha1, or md5.`);
      }
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        let result: string;
        if (operation === 'uuid') {
          result = randomUUID();
        } else if (operation === 'hmac') {
          const secret = resolveText(configValue(state, 'secret') ?? '', ctx);
          if (!secret) throw new Error('Crypto HMAC needs a secret. Add one in the node settings.');
          result = createHmac(algorithm, secret).update(resolveText(configValue(state, 'value') ?? '', ctx)).digest(encoding);
        } else if (operation === 'hash') {
          result = createHash(algorithm).update(resolveText(configValue(state, 'value') ?? '', ctx)).digest(encoding);
        } else {
          throw new Error(`Unknown Crypto operation "${operation}".`);
        }
        output.push({ json: { ...item.json, [outputKey]: result } });
      }
      return { main: output };
    }

    case 'core.csv': {
      const operation = cfgString(state, 'operation', 'parse') === 'stringify' ? 'stringify' : 'parse';
      const delimiter = cfgString(state, 'delimiter', ',') || ',';
      const hasHeader = cfgBool(state, 'hasHeader', true);
      if (operation === 'stringify') {
        const outputKey = outField(state, 'csv');
        const headers: string[] = [];
        for (const item of inputItems) {
          for (const key of Object.keys(item.json)) if (!headers.includes(key)) headers.push(key);
        }
        const escapeCell = (value: unknown): string => {
          if (value === undefined || value === null) return '';
          const text = typeof value === 'object' ? safeJson(value) : stringifyValue(value);
          return delimiter === ',' ? (/[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text) : (text.includes(delimiter) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text);
        };
        const lines = [headers.map(escapeCell).join(delimiter)];
        for (const item of inputItems) lines.push(headers.map((key) => escapeCell(item.json[key])).join(delimiter));
        return { main: [{ json: { [outputKey]: headers.length ? lines.join('\n') : '' } }] };
      }
      const output: Item[] = [];
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const text = resolveText(configValue(state, 'value') ?? '', ctx);
        const rows = parseCsvRows(text, delimiter[0]);
        if (rows.length === 0) continue;
        const headerRow = hasHeader ? rows[0].map((cell, idx) => cell.trim() || `column_${idx + 1}`) : [];
        const dataRows = hasHeader ? rows.slice(1) : rows;
        for (const row of dataRows) {
          const json: Record<string, unknown> = {};
          const width = Math.max(row.length, hasHeader ? headerRow.length : 0);
          for (let col = 0; col < width; col += 1) {
            const key = hasHeader ? headerRow[col] ?? `column_${col + 1}` : `column_${col + 1}`;
            json[key] = row[col] ?? '';
          }
          output.push({ json });
        }
      }
      return { main: output };
    }

    case 'core.subworkflow': {
      const key = resolveText(configValue(state, 'workflow') ?? '', ctxFor(state, inputItems[0], 0)).trim();
      if (!key) throw new Error('Sub-workflow needs a workflow name or ID.');
      const depth = state.options.depth ?? 0;
      if (depth >= 4) throw new Error('Sub-workflow nesting is limited to 4 levels.');
      const child = state.options.resolveWorkflow?.(key);
      if (!child) {
        throw new Error(`Sub-workflow "${key}" was not found. Add the exact workflow name or ID.`);
      }
      if (child.id === state.workflow.id) throw new Error('A workflow cannot call itself as a sub-workflow.');
      const waitForResult = cfgBool(state, 'waitForResult', true);
      const output: Item[] = [];
      const parentRemaining =
        state.deadlineAt !== undefined ? Math.max(1, state.deadlineAt - Date.now()) : undefined;
      const childLimit = child.settings?.timeoutMs;
      const childForRun: Workflow =
        parentRemaining !== undefined &&
        (typeof childLimit !== 'number' || !Number.isFinite(childLimit) || childLimit <= 0 || parentRemaining < childLimit)
          ? {
              ...child,
              settings: { ...(child.settings ?? {}), timeoutMs: parentRemaining },
            }
          : child;
      for (const item of inputItems) {
        const childRun = await runWorkflow(childForRun, {
          mode: 'test',
          allowPinnedData: state.options.allowPinnedData === true,
          triggerData: item.json,
          credentials: state.options.credentials,
          variables: state.options.variables,
          resolveWorkflow: state.options.resolveWorkflow,
          depth: depth + 1,
          fetchImpl: state.fetchImpl,
          sleep: state.options.sleep,
          skipErrorWorkflow: true,
        });
        if (childRun.status !== 'success') {
          throw new Error(`Sub-workflow "${child.name}" failed: ${childRun.error ?? 'unknown error'}`);
        }
        if (waitForResult) output.push(...childRun.output);
        else output.push(item);
      }
      return { main: output };
    }

    case 'core.respond': {
      const statusCode = Math.min(599, Math.max(200, Math.trunc(cfgNumber(state, 'statusCode', 200))));
      const headers: Record<string, string> = {};
      const headerCtx = ctxFor(state, inputItems[0] ?? { json: {} }, 0);
      for (const entry of normalizeKv(configValue(state, 'headers'))) {
        const name = entry.name.trim();
        if (!name) continue;
        const value = resolveValue(entry.value, headerCtx);
        headers[name] = value === undefined || value === null ? '' : stringifyValue(value);
      }
      const rawBody = configValue(state, 'body');
      let body: unknown;
      if (rawBody === undefined || rawBody === null || (typeof rawBody === 'string' && !rawBody.trim())) {
        body = inputItems.map((item) => item.json);
      } else {
        const resolved = resolveValue(rawBody, headerCtx);
        if (typeof resolved === 'string') {
          try {
            body = JSON.parse(resolved);
          } catch {
            body = resolved;
          }
        } else {
          body = resolved;
        }
      }
      state.executionMeta.response = {
        status: statusCode,
        body,
        ...(Object.keys(headers).length ? { headers } : {}),
      };
      return { main: inputItems };
    }

    case 'action.slack': {
      const output: Item[] = [];
      const urlRaw = configValue(state, 'webhookUrl') ?? '';
      const messageRaw = configValue(state, 'message') ?? '';
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const url = resolveText(urlRaw, ctx).trim();
        if (!/^https?:\/\//i.test(url)) {
          throw new Error('Slack needs an incoming webhook URL. Add it in the node settings.');
        }
        const message = resolveText(messageRaw, ctx);
        if (!message.trim()) throw new Error('Slack message is empty. Add a message in the node settings.');
        await postJson(state, url, { text: message }, 'Slack webhook');
        output.push({ json: { ...item.json, sent: true, channel: 'slack' } });
      }
      return { main: output };
    }

    case 'action.discord': {
      const output: Item[] = [];
      const urlRaw = configValue(state, 'webhookUrl') ?? '';
      const contentRaw = configValue(state, 'content') ?? '';
      const usernameRaw = configValue(state, 'username') ?? '';
      for (let i = 0; i < inputItems.length; i += 1) {
        const item = inputItems[i];
        const ctx = ctxFor(state, item, i);
        const url = resolveText(urlRaw, ctx).trim();
        if (!/^https?:\/\//i.test(url)) {
          throw new Error('Discord needs a channel webhook URL. Add it in the node settings.');
        }
        const content = resolveText(contentRaw, ctx);
        if (!content.trim()) throw new Error('Discord message is empty. Add a message in the node settings.');
        const body: Record<string, unknown> = { content };
        const username = resolveText(usernameRaw, ctx).trim();
        if (username) body.username = username;
        await postJson(state, url, body, 'Discord webhook');
        output.push({ json: { ...item.json, sent: true, channel: 'discord' } });
      }
      return { main: output };
    }

    default: {
      if (node.type.startsWith('app.')) {
        return { main: await executeIntegration(state) };
      }
      if (node.type.startsWith('custom.')) {
        return { main: await executeCustomNode(state) };
      }
      throw new Error(
        `Unknown node type "${node.type}". This workflow may use a node from another tool. Replace or remove "${node.name}".`,
      );
    }
  }
}

/* ---------------------------- Graph handling --------------------------- */

function normalizeEdges(workflow: Workflow, nodeMap: Map<string, WorkflowNode>): NormalizedEdge[] {
  const edges: WorkflowEdge[] = Array.isArray(workflow.edges) ? workflow.edges : [];
  const normalized: NormalizedEdge[] = [];
  for (const edge of edges) {
    if (!edge || typeof edge !== 'object') continue;
    const source = nodeMap.get(edge.source);
    const target = nodeMap.get(edge.target);
    if (!source || !target) continue;
    if (source.type === 'core.note' || target.type === 'core.note') continue;
    const sourceDef = getNodeType(source.type);
    const targetDef = getNodeType(target.type);
    const dynamicOutputs = getNodeOutputs(source, sourceDef);
    const outputs = dynamicOutputs.length ? dynamicOutputs : [DEFAULT_OUTPUT];
    const inputs = targetDef?.inputs?.length ? targetDef.inputs : targetDef ? [] : [DEFAULT_FIRST_INPUT];
    if (inputs.length === 0) continue;
    let sourceHandle: string;
    if (edge.sourceHandle && outputs.some((port) => port.id === edge.sourceHandle)) {
      sourceHandle = edge.sourceHandle;
    } else if (edge.sourceHandle === 'error') {
      // The step no longer sends failures to an error output. Do not turn that edge into a normal edge.
      continue;
    } else {
      sourceHandle = outputs[0].id;
    }
    const targetHandle = edge.targetHandle && inputs.some((port) => port.id === edge.targetHandle)
      ? edge.targetHandle
      : inputs[0].id;
    normalized.push({ source: source.id, sourceHandle, target: target.id, targetHandle });
  }
  return normalized;
}

function computeReachable(startId: string, nodes: WorkflowNode[], edges: NormalizedEdge[]): Set<string> {
  const nodeIds = new Set(nodes.map((n) => n.id));
  const outgoing = new Map<string, string[]>();
  for (const edge of edges) {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge.target);
    outgoing.set(edge.source, list);
  }
  const reachable = new Set<string>([startId]);
  const queue = [startId];
  while (queue.length) {
    const current = queue.shift() as string;
    for (const next of outgoing.get(current) ?? []) {
      if (!reachable.has(next)) {
        reachable.add(next);
        queue.push(next);
      }
    }
  }
  return reachable;
}

function summarizeNodeOutput(outputs: ItemsByHandle, def: NodeTypeDef | undefined): NamedNodeOutput {
  const handles = def?.outputs?.length ? def.outputs.map((port) => port.id) : Object.keys(outputs);
  let chosen: Item[] = [];
  for (const handle of handles) {
    const items = outputs[handle];
    if (items && items.length) {
      chosen = items;
      break;
    }
  }
  if (!chosen.length) {
    chosen = Object.values(outputs).find((items) => items && items.length) ?? [];
  }
  return { json: chosen[0]?.json ?? {}, all: chosen.map((item) => item.json) };
}

function collectTerminalOutputs(
  reachNodes: WorkflowNode[],
  reachEdges: NormalizedEdge[],
  completed: Map<string, ItemsByHandle>,
): Item[] {
  const sources = new Set(reachEdges.map((edge) => edge.source));
  const output: Item[] = [];
  for (const node of reachNodes) {
    if (sources.has(node.id)) continue;
    const nodeOutputs = completed.get(node.id);
    if (!nodeOutputs) continue;
    const def = getNodeType(node.type);
    const handles = def?.outputs?.length ? def.outputs.map((port) => port.id) : Object.keys(nodeOutputs);
    for (const handle of handles) {
      if (REJECT_HANDLES.has(handle)) continue;
      const items = nodeOutputs[handle];
      if (items?.length) output.push(...items);
    }
  }
  return output;
}

function makeStep(
  node: WorkflowNode,
  status: StepRun['status'],
  startedMs: number,
  input: Item[],
  output: ItemsByHandle,
  extra: { error?: string; logs?: string[]; attempts?: number; pinned?: boolean; routedToError?: boolean } = {},
): StepRun {
  const finished = Date.now();
  const step: StepRun = {
    nodeId: node.id,
    nodeName: node.name,
    nodeType: node.type,
    status,
    startedAt: new Date(startedMs).toISOString(),
    finishedAt: new Date(finished).toISOString(),
    durationMs: Math.max(0, finished - startedMs),
    input,
    output,
  };
  if (extra.error) step.error = extra.error;
  if (extra.logs && extra.logs.length) step.logs = extra.logs;
  if (extra.attempts !== undefined) step.attempts = extra.attempts;
  if (extra.pinned) step.pinned = true;
  if (extra.routedToError) step.routedToError = true;
  return step;
}

/** Keep trigger input for retries, without request headers or auth values. */
function retryableInput(triggerData: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (!triggerData) return undefined;
  try {
    const copy = JSON.parse(JSON.stringify(triggerData)) as unknown;
    if (!isPlainObject(copy)) return undefined;
    if ('body' in copy && ('method' in copy || 'query' in copy)) delete copy.headers;
    return copy;
  } catch {
    return undefined;
  }
}

/**
 * Run a workflow from its trigger (or from options.startNodeId) and return a full execution record.
 * Logical failures become an Execution with status "error"; this function does not throw for them.
 */
export async function runWorkflow(workflow: Workflow, options: RunOptions = {}): Promise<Execution> {
  const startedMs = Date.now();
  const runDate = new Date(startedMs);
  const startedAt = runDate.toISOString();
  const mode: ExecutionMode = options.mode ?? 'manual';
  const executionId = newId('exec');
  // Wrap the global fetch so browsers keep `this` bound to the global object.
  const fetchImpl: typeof fetch = options.fetchImpl ?? ((input, init) => fetch(input, init));
  const timeoutMs = workflowTimeoutLimit(workflow);
  const deadlineAt = timeoutMs !== undefined ? startedMs + timeoutMs : undefined;
  const timeoutMessage = timeoutMs !== undefined ? formatWorkflowTimeoutMessage(timeoutMs) : undefined;
  const makeTimeoutError = () => new WorkflowTimeoutError(timeoutMs ?? 0);
  const deadlinePassed = () => deadlineAt !== undefined && Date.now() >= deadlineAt;
  const raceDeadline = <T,>(promise: Promise<T>): Promise<T> => {
    if (deadlineAt === undefined) return promise;
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) {
      promise.catch(() => undefined);
      return Promise.reject(makeTimeoutError());
    }
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(makeTimeoutError()), remaining);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  };
  const sleepUntilDeadline = async (ms: number): Promise<void> => {
    const sleepFn = options.sleep;
    if (deadlineAt === undefined) {
      await (sleepFn ?? sleepReal)(ms);
      return;
    }
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) throw makeTimeoutError();
    const waitMs = Math.max(0, Math.min(ms, remaining));
    if (sleepFn) {
      await raceDeadline(Promise.resolve(sleepFn(waitMs)));
    } else {
      await sleepReal(waitMs);
    }
    if (deadlinePassed() || waitMs >= remaining) throw makeTimeoutError();
  };
  const allowPinnedData = options.allowPinnedData ?? (mode === 'manual' || mode === 'test');
  const runOptions: RunOptions = {
    ...(deadlineAt === undefined ? options : { ...options, sleep: sleepUntilDeadline }),
    allowPinnedData,
  };
  const steps: StepRun[] = [];
  let triggerNodeId: string | undefined;
  let terminalOutput: Item[] = [];

  try {
    if ((options.depth ?? 0) > 4) throw new Error('Sub-workflow nesting is limited to 4 levels.');
    const nodes = Array.isArray(workflow.nodes) ? workflow.nodes : [];
    const runnableNodes = nodes.filter((node) => node && node.type !== 'core.note');
    const nodeMap = new Map<string, WorkflowNode>();
    for (const node of runnableNodes) {
      if (node && typeof node.id === 'string') nodeMap.set(node.id, node);
    }
    if (nodes.length === 0) {
      throw new Error('This workflow has no nodes. Add a trigger or an action first.');
    }
    if (runnableNodes.length === 0) {
      throw new Error('This workflow has no runnable steps. Sticky notes do not run.');
    }

    const firstTrigger = runnableNodes.find((node) => getNodeType(node.type)?.trigger);
    const requestedStart = options.startNodeId;
    let startNode: WorkflowNode | undefined;
    if (requestedStart) {
      startNode = nodeMap.get(requestedStart);
      if (!startNode) {
        const isNote = nodes.some((node) => node.id === requestedStart && node.type === 'core.note');
        if (isNote) {
          startNode = firstTrigger ?? runnableNodes[0];
        } else {
          throw new Error(`Start node "${requestedStart}" was not found in this workflow.`);
        }
      }
    } else {
      startNode = firstTrigger ?? runnableNodes[0];
    }
    triggerNodeId = getNodeType(startNode.type)?.trigger ? startNode.id : firstTrigger?.id;

    const normEdges = normalizeEdges(workflow, nodeMap);
    const reachable = computeReachable(startNode.id, runnableNodes, normEdges);
    const reachNodes = runnableNodes.filter((node) => reachable.has(node.id));
    const reachEdges = normEdges.filter((edge) => reachable.has(edge.source) && reachable.has(edge.target));

    // Detect cycles before doing any work.
    const indegree = new Map<string, number>();
    for (const node of reachNodes) indegree.set(node.id, 0);
    for (const edge of reachEdges) indegree.set(edge.target, (indegree.get(edge.target) ?? 0) + 1);
    const topoQueue = reachNodes.filter((node) => (indegree.get(node.id) ?? 0) === 0).map((node) => node.id);
    let visited = 0;
    for (let qi = 0; qi < topoQueue.length; qi += 1) {
      const id = topoQueue[qi];
      visited += 1;
      for (const edge of reachEdges) {
        if (edge.source !== id) continue;
        const next = (indegree.get(edge.target) ?? 0) - 1;
        indegree.set(edge.target, next);
        if (next === 0) topoQueue.push(edge.target);
      }
    }
    if (visited !== reachNodes.length) {
      throw new Error('This workflow has a loop. Remove the connection that points back to an earlier node.');
    }

    const outgoing = new Map<string, NormalizedEdge[]>();
    const pending = new Map<string, number>();
    for (const node of reachNodes) pending.set(node.id, 0);
    for (const edge of reachEdges) {
      const list = outgoing.get(edge.source) ?? [];
      list.push(edge);
      outgoing.set(edge.source, list);
      pending.set(edge.target, (pending.get(edge.target) ?? 0) + 1);
    }

    const inputs = new Map<string, Record<string, Item[]>>();
    const completed = new Map<string, ItemsByHandle>();
    const namedOutputs: Record<string, NamedNodeOutput> = {};
    const queue: string[] = reachNodes.filter((node) => (pending.get(node.id) ?? 0) === 0).map((node) => node.id);
    const executionMeta: { id: string; mode: ExecutionMode; response?: ExecutionResponse } = {
      id: executionId,
      mode,
    };

    let aborted = false;
    let abortError: string | undefined;

    const deliver = (nodeId: string, outputs: ItemsByHandle) => {
      for (const edge of outgoing.get(nodeId) ?? []) {
        const targetInputs = inputs.get(edge.target) ?? {};
        const list = targetInputs[edge.targetHandle] ?? [];
        list.push(...(outputs[edge.sourceHandle] ?? []));
        targetInputs[edge.targetHandle] = list;
        inputs.set(edge.target, targetInputs);
        const remaining = (pending.get(edge.target) ?? 0) - 1;
        pending.set(edge.target, remaining);
        if (remaining === 0) queue.push(edge.target);
      }
    };

    while (queue.length > 0 && !aborted) {
      if (deadlinePassed()) {
        aborted = true;
        abortError = timeoutMessage ?? 'Workflow timed out.';
        break;
      }
      const nodeId = queue.shift() as string;
      const node = nodeMap.get(nodeId);
      if (!node) continue;
      const def = getNodeType(node.type);
      const isStart = nodeId === startNode.id;
      const isTrigger = Boolean(def?.trigger);
      const firstInputId = def?.inputs?.[0]?.id ?? DEFAULT_FIRST_INPUT.id;
      const firstOutputId = def?.outputs?.[0]?.id ?? DEFAULT_OUTPUT.id;
      const inputByHandle = inputs.get(nodeId) ?? {};
      let stepInput: Item[];

      if (isStart && !isTrigger) {
        const injected: Item[] = [
          { json: isPlainObject(options.triggerData) ? { ...options.triggerData } : {} },
        ];
        inputByHandle[firstInputId] = [...(inputByHandle[firstInputId] ?? []), ...injected];
        inputs.set(nodeId, inputByHandle);
        stepInput = injected;
      } else {
        stepInput = Object.values(inputByHandle).flat();
      }

      const startedStepMs = Date.now();

      // Disabled nodes pass their input through unchanged.
      if (node.disabled) {
        const outputs: ItemsByHandle = { [firstOutputId]: isStart && isTrigger ? [] : stepInput };
        steps.push(makeStep(node, 'skipped', startedStepMs, stepInput, outputs));
        completed.set(nodeId, outputs);
        namedOutputs[node.name] = summarizeNodeOutput(outputs, def);
        deliver(nodeId, outputs);
        continue;
      }

      // Nodes with no incoming items are skipped, unless they are the start node.
      if (!isStart && stepInput.length === 0) {
        steps.push(makeStep(node, 'skipped', startedStepMs, [], {}));
        completed.set(nodeId, {});
        namedOutputs[node.name] = { json: {}, all: [] };
        deliver(nodeId, {});
        continue;
      }

      // Pinned data is a manual/testing aid. Live modes (webhook, schedule, form,
      // chat, error) ignore it and run the real node.
      const pinnedItems = runOptions.allowPinnedData === true ? normalizePinnedData(node.pinnedData) : undefined;
      if (pinnedItems !== undefined) {
        const outputs: ItemsByHandle = { [firstOutputId]: pinnedItems };
        const step = makeStep(node, 'success', startedStepMs, stepInput, outputs, {
          logs: ['Used pinned data; this node did not run.'],
          pinned: true,
        });
        steps.push(step);
        completed.set(nodeId, outputs);
        namedOutputs[node.name] = summarizeNodeOutput(outputs, def);
        deliver(nodeId, outputs);
        continue;
      }

      const state: RunState = {
        workflow,
        node,
        def,
        config: isPlainObject(node.config) ? node.config : {},
        inputItems: stepInput,
        inputByHandle,
        options: runOptions,
        namedOutputs,
        executionMeta,
        runDate,
        logs: [],
        fetchImpl,
        deadlineAt,
        timeoutMs,
      };

      const nodeSettings = node.settings ?? {};
      const errorOutputOn =
        nodeSettings.onError === 'errorOutput' && !isTrigger && (def?.outputs?.length ?? 0) > 0;
      const continueOnError =
        !errorOutputOn &&
        (nodeSettings.onError
          ? nodeSettings.onError === 'continue'
          : workflow.settings?.errorMode === 'continue');
      const retryOn = nodeSettings.retryOnFail === true;
      const rawTries = Math.trunc(Number(nodeSettings.maxTries ?? 2));
      const maxTries = retryOn ? (Number.isFinite(rawTries) ? Math.min(10, Math.max(1, rawTries)) : 2) : 1;
      const rawWait = Math.trunc(Number(nodeSettings.retryWaitMs ?? 500));
      const retryWaitMs = Number.isFinite(rawWait) ? Math.min(60_000, Math.max(0, rawWait)) : 500;
      let attempts = 0;
      let outputs: ItemsByHandle | null = null;
      let lastError: unknown;

      let timedOut = false;
      const timeoutFailure = () => {
        timedOut = true;
        lastError = makeTimeoutError();
      };
      while (attempts < maxTries) {
        if (deadlinePassed()) {
          timeoutFailure();
          break;
        }
        attempts += 1;
        try {
          outputs = await raceDeadline(executeNode(state));
          lastError = undefined;
          break;
        } catch (err) {
          lastError = err;
          if (err instanceof WorkflowTimeoutError || deadlinePassed()) {
            timeoutFailure();
            break;
          }
          if (attempts < maxTries) {
            // Fresh logs for the next try so messages are not repeated.
            state.logs = [];
            if (retryWaitMs > 0) {
              try {
                await sleepUntilDeadline(retryWaitMs);
              } catch (waitErr) {
                if (waitErr instanceof WorkflowTimeoutError || deadlinePassed()) {
                  timeoutFailure();
                  break;
                }
                throw waitErr;
              }
            }
          }
        }
      }
      if (!timedOut && outputs && deadlinePassed()) {
        outputs = null;
        timeoutFailure();
      }

      if (timedOut) {
        if (attempts > 0) {
          const step = makeStep(node, 'error', startedStepMs, stepInput, {}, {
            error: timeoutMessage ?? errorToMessage(lastError),
            logs: state.logs,
            attempts,
          });
          steps.push(step);
        }
        aborted = true;
        abortError = timeoutMessage ?? errorToMessage(lastError);
        break;
      }

      if (outputs) {
        const step = makeStep(node, 'success', startedStepMs, stepInput, outputs, {
          logs: state.logs,
          attempts,
        });
        steps.push(step);
        completed.set(nodeId, outputs);
        namedOutputs[node.name] = summarizeNodeOutput(outputs, def);
        deliver(nodeId, outputs);
      } else {
        const message = errorToMessage(lastError);
        if (errorOutputOn) {
          const items: Item[] =
            stepInput.length > 0
              ? stepInput.map((item) => ({ json: { ...item.json, error: message } }))
              : [{ json: { error: message } }];
          const outputs: ItemsByHandle = { error: items };
          const step = makeStep(node, 'error', startedStepMs, stepInput, outputs, {
            error: message,
            logs: state.logs,
            attempts,
            routedToError: true,
          });
          steps.push(step);
          completed.set(nodeId, outputs);
          namedOutputs[node.name] = summarizeNodeOutput(outputs, def);
          deliver(nodeId, outputs);
        } else if (continueOnError) {
          const outputs: ItemsByHandle = {
            [firstOutputId]: stepInput.map((item) => ({ json: { ...item.json, error: message } })),
          };
          const step = makeStep(node, 'error', startedStepMs, stepInput, outputs, {
            error: message,
            logs: state.logs,
            attempts,
          });
          steps.push(step);
          completed.set(nodeId, outputs);
          namedOutputs[node.name] = summarizeNodeOutput(outputs, def);
          deliver(nodeId, outputs);
        } else {
          const step = makeStep(node, 'error', startedStepMs, stepInput, {}, {
            error: message,
            logs: state.logs,
            attempts,
          });
          steps.push(step);
          aborted = true;
          abortError = `${node.name}: ${message}`;
          break;
        }
      }
    }

    terminalOutput = collectTerminalOutputs(reachNodes, reachEdges, completed);
    const finishedMs = Date.now();
    const execution: Execution = {
      id: executionId,
      workflowId: workflow.id,
      workflowName: workflow.name,
      mode,
      status: aborted ? 'error' : 'success',
      startedAt,
      finishedAt: new Date(finishedMs).toISOString(),
      durationMs: Math.max(0, finishedMs - startedMs),
      steps,
      output: terminalOutput,
    };
    if (abortError) execution.error = abortError;
    if (triggerNodeId) execution.triggerNodeId = triggerNodeId;
    const savedInput = retryableInput(options.triggerData);
    if (savedInput) execution.input = savedInput;
    if (executionMeta.response) execution.response = executionMeta.response;
    return execution;
  } catch (err) {
    const finishedMs = Date.now();
    const execution: Execution = {
      id: executionId,
      workflowId: workflow?.id ?? 'unknown',
      workflowName: workflow?.name ?? 'Untitled workflow',
      mode,
      status: 'error',
      startedAt,
      finishedAt: new Date(finishedMs).toISOString(),
      durationMs: Math.max(0, finishedMs - startedMs),
      steps,
      output: terminalOutput,
      error: errorToMessage(err),
    };
    if (triggerNodeId) execution.triggerNodeId = triggerNodeId;
    return execution;
  }
}
