import { randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BrowserBackend, BrowserRequestError } from '../src/lib/browser/backend';
import { startBrowserScheduler } from '../src/lib/browser/scheduler';
import { memoryStorage, type StorageLike } from '../src/lib/browser/store';
import { NODE_TYPES, getNodeType } from '../shared/catalog';
import { prepareWorkflowExport } from '../src/lib/exportDownload';
import type {
  CredentialMeta,
  CustomNodeDef,
  Execution,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
} from '../shared/types';

const STORAGE_KEY = 'terressamation.browser.v1';
const CANARY = `CANARY-${randomBytes(6).toString('hex')}`;

function canary(label: string): string {
  return `${CANARY}-${label}`;
}

const NETWORK_NODE_TYPES = new Set([
  'core.http',
  'core.graphql',
  'core.webReader',
  'action.slack',
  'action.discord',
]);

let sequence = 0;
let cookieWrites: string[] = [];
let sessionWrites: Array<[string, string]> = [];
let localWrites: Array<[string, string]> = [];

beforeEach(() => {
  cookieWrites = [];
  sessionWrites = [];
  localWrites = [];
  const documentStub = {};
  Object.defineProperty(documentStub, 'cookie', {
    get: () => '',
    set: (value: string) => {
      cookieWrites.push(value);
    },
  });
  vi.stubGlobal('document', documentStub);
  vi.stubGlobal('sessionStorage', {
    getItem: () => null,
    setItem: (key: string, value: string) => {
      sessionWrites.push([key, value]);
    },
    removeItem: () => {},
  });
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: (key: string, value: string) => {
      localWrites.push([key, value]);
    },
    removeItem: () => {},
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type FetchHandler = (input: unknown, init?: RequestInit) => Promise<Response>;

function stubFetch(handler: FetchHandler) {
  const mock = vi.fn(handler);
  vi.stubGlobal('fetch', mock);
  return mock;
}

function forbidNetwork() {
  return stubFetch(async (input) => {
    throw new Error(`Unexpected network call to ${String(input)}`);
  });
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    headers: { 'content-type': 'application/json' },
  });
}

interface TracedStorage {
  storage: StorageLike;
  writes: Array<{ key: string; value: string }>;
  removed: string[];
  map: Map<string, string>;
}

function trackingStorage(options: { keepValues?: boolean } = {}): TracedStorage {
  const map = new Map<string, string>();
  const writes: Array<{ key: string; value: string }> = [];
  const removed: string[] = [];
  const keepValues = options.keepValues !== false;
  const storage: StorageLike = {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      writes.push({ key, value: keepValues ? value : '' });
      map.set(key, value);
    },
    removeItem: (key) => {
      removed.push(key);
      map.delete(key);
    },
  };
  return { storage, writes, removed, map };
}

function expectOnlyLocalStorage(traced: TracedStorage) {
  expect(traced.writes.length).toBeGreaterThan(0);
  for (const write of traced.writes) {
    expect(write.key, 'every persistence write must use the single documented browser key').toBe(STORAGE_KEY);
  }
  expect(traced.removed).toEqual([]);
  expect([...traced.map.keys()]).toEqual([STORAGE_KEY]);
  expect(cookieWrites).toEqual([]);
  expect(sessionWrites).toEqual([]);
  expect(localWrites).toEqual([]);
}

function makeNode(id: string, type: string, config: Record<string, unknown> = {}): WorkflowNode {
  const def = getNodeType(type);
  if (!def) throw new Error(`Unknown catalog node type: ${type}`);
  sequence += 1;
  return {
    id,
    type,
    name: id,
    position: { x: sequence * 40, y: 80 },
    config: { ...structuredClone(def.defaults), ...config },
  };
}

function link(source: string, target: string, sourceHandle = 'main', targetHandle = 'main'): WorkflowEdge {
  sequence += 1;
  return {
    id: `e${sequence}`,
    source,
    target,
    sourceHandle,
    targetHandle,
  };
}

async function createWorkflow(
  backend: BrowserBackend,
  name: string,
  nodes: WorkflowNode[],
  edges: WorkflowEdge[],
  active = false,
): Promise<Workflow> {
  sequence += 1;
  const created = (await backend.request('POST', '/api/workflows', {
    name: `${name} ${sequence}`,
    workflow: { nodes, edges },
  })) as { workflow: Workflow };
  if (!active) return created.workflow;
  const updated = (await backend.request('PUT', `/api/workflows/${created.workflow.id}`, { active: true })) as {
    workflow: Workflow;
  };
  return updated.workflow;
}

async function runWorkflow(
  backend: BrowserBackend,
  workflow: Workflow,
  triggerData: Record<string, unknown>,
): Promise<Execution> {
  const result = (await backend.request('POST', `/api/workflows/${workflow.id}/run`, { triggerData })) as {
    execution: Execution;
  };
  return result.execution;
}

function baseTriggerData(): Record<string, unknown> {
  return {
    name: `Ada ${canary('name')}`,
    title: `Report ${canary('title')}`,
    message: `Please help with ${canary('message')}`,
    text: `Private note ${CANARY} ada@example.com +1 555-123-4567 card 4111 1111 1111 1111 spam offer`,
    email: 'ada@example.com',
    phone: '+1 555-123-4567',
    status: 'active',
    score: 60,
    category: 'urgent',
    items: [canary('item-a'), canary('item-b')],
    values: [1, 2, 3],
    payload: JSON.stringify({ note: canary('payload') }),
    input: canary('input'),
    id: canary('id'),
    before: `old line ${canary('before')}`,
    after: `new line ${canary('after')}`,
    at: '2027-01-01T00:00:00.000Z',
    sendAt: '2020-01-01T00:00:00.000Z',
    url: 'https://example.com/page?x=1',
    body: `<rss version="2.0"><channel><title>Local feed</title><item><title>${canary('rss')}</title><link>https://example.com/feed</link></item></channel></rss>`,
  };
}

function mainJson(step: Execution['steps'][number] | undefined): Record<string, unknown> {
  return (step?.output?.main?.[0]?.json ?? {}) as Record<string, unknown>;
}

async function runSingleNode(
  backend: BrowserBackend,
  type: string,
  config: Record<string, unknown> = {},
  triggerData: Record<string, unknown> = baseTriggerData(),
): Promise<{ workflow: Workflow; execution: Execution; step: Execution['steps'][number] | undefined }> {
  const trigger = makeNode('trigger', 'trigger.manual', { samplePayload: '{}' });
  const node = makeNode('step', type, config);
  const workflow = await createWorkflow(backend, `Pen ${type}`, [trigger, node], [link('trigger', 'step')]);
  const execution = await runWorkflow(backend, workflow, triggerData);
  return { workflow, execution, step: execution.steps.find((entry) => entry.nodeId === 'step') };
}

interface SimpleCase {
  type: string;
  config?: Record<string, unknown>;
  data?: Record<string, unknown>;
  status?: 'success' | 'error';
  error?: RegExp;
  skipStep?: boolean;
  check?: (execution: Execution, step: Execution['steps'][number] | undefined) => void;
}

const SIMPLE_CASES: SimpleCase[] = [
  {
    type: 'core.template',
    check: (_execution, step) => expect(String(mainJson(step).text)).toContain(canary('name')),
  },
  {
    type: 'core.set',
    config: { fields: [{ name: 'tag', value: '{{ $json.name }}' }] },
    check: (_execution, step) => expect(String(mainJson(step).tag)).toContain(canary('name')),
  },
  {
    type: 'core.code',
    config: {
      code: 'return $input.all().map((item) => ({ ...item.json, codeOut: item.json.name }));',
    },
    check: (_execution, step) => expect(String(mainJson(step).codeOut)).toContain(canary('name')),
  },
  {
    type: 'core.markdown',
    check: (_execution, step) => expect(JSON.stringify(mainJson(step))).toContain(canary('name')),
  },
  {
    type: 'core.xml',
    config: {
      operation: 'parse',
      value: `<order id="42"><item>${canary('xml')}</item></order>`,
      outputField: 'data',
    },
    check: (_execution, step) => expect(JSON.stringify(mainJson(step))).toContain(canary('xml')),
  },
  {
    type: 'core.html',
    config: {
      operation: 'text',
      value: `<html><head><title>${canary('html-title')}</title></head><body><p>${canary('html-text')}</p></body></html>`,
      outputField: 'data',
    },
    check: (_execution, step) => expect(JSON.stringify(mainJson(step))).toContain(canary('html-text')),
  },
  {
    type: 'core.wait',
    config: { seconds: 0 },
    check: (_execution, step) => expect(String(mainJson(step).name)).toContain(canary('name')),
  },
  {
    type: 'core.splitOut',
    check: (execution) => {
      expect(execution.output).toHaveLength(2);
      const text = JSON.stringify(execution.output);
      expect(text).toContain(canary('item-a'));
      expect(text).toContain(canary('item-b'));
    },
  },
  {
    type: 'core.aggregate',
    check: (_execution, step) => expect(Array.isArray(mainJson(step).items)).toBe(true),
  },
  {
    type: 'core.limit',
    check: (_execution, step) => expect(String(mainJson(step).name)).toContain(canary('name')),
  },
  {
    type: 'core.sort',
    check: (_execution, step) => expect(mainJson(step).score).toBe(60),
  },
  {
    type: 'core.dedupe',
    config: { field: '{{ $json.email }}' },
    check: (_execution, step) => expect(mainJson(step).email).toBe('ada@example.com'),
  },
  {
    type: 'core.json',
    config: { mode: 'parse', value: '{{ $json.payload }}', outputField: 'data' },
    check: (_execution, step) => expect(JSON.stringify(mainJson(step).data)).toContain(canary('payload')),
  },
  {
    type: 'core.dateTime',
    config: { operation: 'add', value: '{{ $json.at }}', amount: 1, unit: 'days', outputField: 'date' },
    check: (_execution, step) => expect(String(mainJson(step).date)).toMatch(/^2027-01-02/),
  },
  {
    type: 'core.crypto',
    check: (_execution, step) => expect(String(mainJson(step).hash)).toMatch(/^[0-9a-f]{64}$/),
  },
  {
    type: 'core.csv',
    config: {
      operation: 'parse',
      value: `name,email\n${canary('csv')},ada@example.com`,
      delimiter: ',',
      hasHeader: true,
      outputField: 'csv',
    },
    check: (_execution, step) => expect(String(mainJson(step).name)).toContain(canary('csv')),
  },
  {
    type: 'core.base64',
    check: (_execution, step) =>
      expect(mainJson(step).data).toBe(Buffer.from(canary('input'), 'utf8').toString('base64')),
  },
  {
    type: 'core.jwt',
    config: {
      operation: 'sign',
      payload: '{"sub":"{{ $json.id }}"}',
      secret: `jwt-${CANARY}-signing`,
      expiresInSeconds: 60,
      outputField: 'data',
    },
    check: (_execution, step) => expect(String(mainJson(step).data).split('.')).toHaveLength(3),
  },
  {
    type: 'core.url',
    check: (_execution, step) => expect(JSON.stringify(mainJson(step).data)).toContain('example.com'),
  },
  {
    type: 'core.text',
    check: (_execution, step) =>
      expect(mainJson(step).data).toBe(String(baseTriggerData().text).toUpperCase()),
  },
  {
    type: 'core.regex',
    config: { operation: 'match', value: '{{ $json.text }}', pattern: '\\d+', flags: 'g' },
    check: (_execution, step) => expect(String(mainJson(step).data)).toMatch(/\d+/),
  },
  {
    type: 'core.number',
    check: (_execution, step) => expect(mainJson(step).data).toBe(6),
  },
  {
    type: 'core.list',
    check: (_execution, step) => expect(String(mainJson(step).data)).toContain(canary('item-a')),
  },
  {
    type: 'core.htmlTable',
    config: {
      value: `<table><tr><th>Name</th></tr><tr><td>${canary('table')}</td></tr></table>`,
      tableIndex: 0,
    },
    check: (execution) => expect(JSON.stringify(execution.output)).toContain(canary('table')),
  },
  {
    type: 'core.textTable',
    config: {
      operation: 'parse',
      value: `name\n${canary('textTable')}`,
      delimiter: ',',
      hasHeader: true,
      outputField: 'data',
    },
    check: (execution) => expect(JSON.stringify(execution.output)).toContain(canary('textTable')),
  },
  {
    type: 'core.gzip',
    check: (_execution, step) => {
      expect(typeof mainJson(step).data).toBe('string');
      expect(String(mainJson(step).data).length).toBeGreaterThan(10);
      expect(String(mainJson(step).data)).not.toContain('ada@example.com');
    },
  },
  {
    type: 'core.rss',
    check: (execution) => expect(JSON.stringify(execution.output)).toContain(canary('rss')),
  },
  {
    type: 'core.mask',
    config: { operation: 'maskText', text: '{{ $json.text }}', patterns: 'all', outputField: 'masked' },
    check: (_execution, step) => {
      const masked = String(mainJson(step).masked);
      expect(masked).toContain('[email]');
      expect(masked).toContain('[phone]');
      expect(masked).toContain('[card]');
      expect(masked).not.toContain('ada@example.com');
      expect(masked).not.toContain('555-123-4567');
      expect(masked).not.toContain('4111 1111 1111 1111');
      expect(masked).toContain(CANARY);
    },
  },
  {
    type: 'core.jsonSchema',
    data: { name: canary('schema'), age: 30 },
    check: (_execution, step) => {
      const validation = mainJson(step).validation as { valid?: boolean };
      expect(validation?.valid).toBe(true);
    },
  },
  {
    type: 'core.diff',
    check: (_execution, step) => {
      const diff = mainJson(step).diff as { changed?: boolean };
      expect(diff?.changed).toBe(true);
    },
  },
  {
    type: 'core.yaml',
    config: {
      operation: 'yamlToJson',
      value: `name: ${canary('yaml')}\nrole: Engineer\n`,
      outputField: 'data',
    },
    check: (_execution, step) => {
      const data = mainJson(step).data as { name?: string };
      expect(data?.name).toBe(canary('yaml'));
    },
  },
  {
    type: 'core.jsonl',
    config: {
      operation: 'parse',
      value: `{"name":"${canary('jsonl')}"}\n{"name":"second"}`,
      outputField: 'data',
    },
    check: (execution) => {
      expect(execution.output).toHaveLength(2);
      expect(JSON.stringify(execution.output)).toContain(canary('jsonl'));
    },
  },
  {
    type: 'core.note',
    config: { text: canary('note') },
    skipStep: true,
    check: (execution) => {
      expect(execution.steps.map((step) => step.nodeType)).toEqual(['trigger.manual']);
    },
  },
  {
    type: 'core.file',
    config: { operation: 'read', path: `${canary('file')}.txt`, outputField: 'data' },
    status: 'error',
    error: /only available in the server edition/i,
  },
  {
    type: 'core.stopError',
    config: { message: 'Stopped for {{ $json.name }}' },
    status: 'error',
    error: new RegExp(canary('name')),
  },
  {
    type: 'logic.if',
    check: (_execution, step) => {
      expect(step?.output.true?.length).toBe(1);
      expect(JSON.stringify(step?.output.true)).toContain(canary('name'));
    },
  },
  {
    type: 'logic.filter',
    check: (_execution, step) => expect(step?.output.kept?.length).toBe(1),
  },
  {
    type: 'logic.switch',
    check: (_execution, step) => expect(step?.output.case1?.length).toBe(1),
  },
  {
    type: 'logic.noop',
    check: (_execution, step) => expect(String(mainJson(step).name)).toContain(canary('name')),
  },
  {
    type: 'logic.chance',
    config: { percent: 100 },
    check: (_execution, step) => expect(step?.output.true?.length).toBe(1),
  },
  {
    type: 'logic.errorCheck',
    check: (_execution, step) => expect(step?.output.ok?.length).toBe(1),
  },
  {
    type: 'logic.waitUntil',
    config: { until: '{{ $json.sendAt }}', maxSeconds: 0 },
    check: (_execution, step) => expect(String(mainJson(step).name)).toContain(canary('name')),
  },
  {
    type: 'logic.lookup',
    config: { value: '{{ $json.status }}', table: '{"active":"Customer"}', ignoreCase: true, outputField: 'label' },
    check: (_execution, step) => expect(step?.output.matched?.[0]?.json.label).toBe('Customer'),
  },
  {
    type: 'logic.timeWindow',
    config: { time: '{{ $json.at }}', start: '00:00', end: '23:59', weekdays: '', timezone: 'UTC' },
    check: (_execution, step) => expect(step?.output.inside?.length).toBe(1),
  },
  {
    type: 'logic.topPerGroup',
    config: { groupBy: '{{ $json.category }}', sortBy: '{{ $json.score }}', order: 'desc', max: 1 },
    check: (_execution, step) => expect(step?.output.main?.length).toBe(1),
  },
  {
    type: 'logic.firstValue',
    config: { first: '{{ $json.missing }}', second: '{{ $json.email }}', third: '', outputField: 'picked' },
    check: (_execution, step) => expect(mainJson(step).picked).toBe('ada@example.com'),
  },
  {
    type: 'ai.agent',
    check: (_execution, step) => expect(String(mainJson(step).text).length).toBeGreaterThan(0),
  },
  {
    type: 'ai.summarize',
    check: (_execution, step) => expect(String(mainJson(step).summary).length).toBeGreaterThan(0),
  },
  {
    type: 'ai.classify',
    check: (_execution, step) => expect(String(mainJson(step).category).length).toBeGreaterThan(0),
  },
  {
    type: 'ai.extract',
    data: { message: 'Name: Ada email: ada@example.com company: Northwind priority: high' },
    check: (_execution, step) => expect(typeof mainJson(step).data).toBe('object'),
  },
  {
    type: 'ai.sentiment',
    data: { message: `I love this tool ${canary('sentiment')}` },
    check: (_execution, step) => expect(String(mainJson(step).sentiment).length).toBeGreaterThan(0),
  },
  {
    type: 'ai.translate',
    check: (_execution, step) => expect(String(mainJson(step).translation).length).toBeGreaterThan(0),
  },
  {
    type: 'ai.route',
    check: (_execution, step) => {
      const count = ['category1', 'category2', 'category3', 'fallback'].reduce(
        (total, handle) => total + (step?.output[handle]?.length ?? 0),
        0,
      );
      expect(count).toBe(1);
    },
  },
  {
    type: 'ai.knowledge',
    data: { message: 'How long does shipping take?', name: canary('kb') },
    check: (_execution, step) => {
      expect(String(mainJson(step).answer)).toContain('Shipping');
      expect(JSON.stringify(mainJson(step))).toContain(canary('kb'));
    },
  },
  {
    type: 'ai.safety',
    config: { text: '{{ $json.text }}', bannedWords: 'spam' },
    check: (_execution, step) => {
      expect(mainJson(step).safe).toBe(false);
      expect(String(mainJson(step).redacted)).toContain('[email]');
      expect(JSON.stringify(mainJson(step).flags)).toContain('email');
    },
  },
  {
    type: 'logic.pick',
    config: { count: 1, unique: true, seed: 'everyday' },
    check: (execution) => {
      expect(execution.output).toHaveLength(1);
      expect(JSON.stringify(execution.output)).toContain(CANARY);
    },
  },
  {
    type: 'core.units',
    config: { value: '{{ $json.score }}', preset: 'kg-to-lb', decimals: 2, outputField: 'result' },
    check: (_execution, step) => {
      expect(mainJson(step).result).toBe(132.28);
      expect(mainJson(step).unit).toBe('pounds');
    },
  },
  {
    type: 'core.dateDiff',
    config: { from: '2027-01-02', to: '2027-01-20', timezone: 'UTC', outputField: 'difference' },
    check: (_execution, step) => {
      const diff = mainJson(step).difference as { days?: number; label?: string };
      expect(diff?.days).toBe(18);
      expect(diff?.label).toBe('in 18 days');
    },
  },
  {
    type: 'core.timeZone',
    config: {
      value: '2027-03-10T15:00',
      fromZone: 'America/New_York',
      toZone: 'Europe/Paris',
      format: 'YYYY-MM-DD HH:mm',
      outputField: 'localTime',
    },
    check: (_execution, step) => expect(mainJson(step).localTime).toBe('2027-03-10 21:00'),
  },
  {
    type: 'core.extractInfo',
    config: { text: '{{ $json.text }}', find: 'emails', outputField: 'found' },
    check: (_execution, step) => expect(mainJson(step).found).toEqual(['ada@example.com']),
  },
  {
    type: 'core.priceCalc',
    config: { amount: '{{ $json.score }}', discountPercent: 10, taxPercent: 8, tipPercent: 20, people: 4, outputField: 'price' },
    check: (_execution, step) => {
      const price = mainJson(step).price as { total?: number; perPerson?: number };
      expect(price?.total).toBe(69.12);
      expect(price?.perPerson).toBe(17.28);
    },
  },
  {
    type: 'core.recipeScale',
    config: { ingredients: '1 1/2 cups flour\n2 eggs', fromServings: 2, toServings: 3, outputField: 'ingredients' },
    check: (_execution, step) => expect(mainJson(step).ingredients).toBe('2 1/4 cups flour\n3 eggs'),
  },
  {
    type: 'core.cleanText',
    config: { operation: 'slug', text: '{{ $json.name }}', outputField: 'cleaned' },
    check: (_execution, step) => {
      const cleaned = String(mainJson(step).cleaned);
      expect(cleaned).toMatch(/^[a-z0-9-]+$/);
      expect(cleaned).toContain('ada');
    },
  },
  {
    type: 'core.textStats',
    config: { text: '{{ $json.text }}', outputField: 'stats' },
    check: (_execution, step) => {
      const stats = mainJson(step).stats as { words?: number; readingMinutes?: number };
      expect(stats?.words).toBeGreaterThan(0);
      expect(stats?.readingMinutes).toBeGreaterThanOrEqual(1);
    },
  },
  {
    type: 'core.tally',
    config: { field: '{{ $json.items }}', ignoreCase: true, max: 10 },
    check: (execution) => {
      expect(execution.output).toHaveLength(2);
      const first = execution.output[0]?.json as { value?: string; count?: number };
      expect(String(first?.value)).toContain(CANARY);
      expect(first?.count).toBe(1);
    },
  },
];

const DEDICATED_LOCAL_TYPES = [
  'trigger.manual',
  'trigger.webhook',
  'trigger.form',
  'trigger.chat',
  'trigger.schedule',
  'core.merge',
  'logic.compare',
  'core.subworkflow',
  'core.respond',
];

describe('browser runtime local-only workflows', () => {
  it('covers every non-network catalog node type exactly', () => {
    const expected = NODE_TYPES.filter(
      (def) => !def.type.startsWith('app.') && !NETWORK_NODE_TYPES.has(def.type),
    )
      .map((def) => def.type)
      .sort();
    const covered = [...new Set([...SIMPLE_CASES.map((entry) => entry.type), ...DEDICATED_LOCAL_TYPES])].sort();
    expect(covered).toEqual(expected);
    expect(expected.length).toBeGreaterThanOrEqual(60);
  });

  it(
    'runs every single-node local workflow with canary data and zero fetch calls',
    async () => {
      const traced = trackingStorage({ keepValues: false });
      const backend = new BrowserBackend(traced.storage);
      const fetchMock = forbidNetwork();

      for (const entry of SIMPLE_CASES) {
        const { execution, step } = await runSingleNode(
          backend,
          entry.type,
          entry.config,
          entry.data ?? baseTriggerData(),
        );
        const expectedStatus = entry.status ?? 'success';
        expect(execution.status, `${entry.type}: ${execution.error ?? ''}`).toBe(expectedStatus);
        if (entry.error) {
          expect(execution.error ?? '', `${entry.type} error text`).toMatch(entry.error);
        }
        if (!entry.skipStep) {
          expect(step, `${entry.type} step record`).toBeTruthy();
          expect(step?.nodeType).toBe(entry.type);
        }
        entry.check?.(execution, step);
      }

      expect(fetchMock).not.toHaveBeenCalled();
      expectOnlyLocalStorage(traced);
      const raw = traced.storage.getItem(STORAGE_KEY) ?? '';
      expect(raw).toContain(canary('name'));
      expect(raw).toContain(canary('input'));
    },
    60_000,
  );

  it(
    'runs Merge, Compare, and Sub-workflow graphs locally with canary data',
    async () => {
      const traced = trackingStorage({ keepValues: false });
      const backend = new BrowserBackend(traced.storage);
      const fetchMock = forbidNetwork();

      // Merge by key with two branches.
      const mergeItems = [
        { side: 'a', id: 1, name: canary('merge-a') },
        { side: 'b', id: 1, role: 'billing' },
        { side: 'b', id: 3, extra: canary('merge-b') },
      ];
      const mergeTrigger = makeNode('trigger', 'trigger.manual', {});
      const mergeCode = makeNode('code', 'core.code', {
        code: `return ${JSON.stringify(mergeItems)};`,
      });
      const mergeGate = makeNode('gate', 'logic.if', {
        conditions: [{ left: '{{ $json.side }}', operator: 'equals', right: 'a' }],
      });
      const merge = makeNode('merge', 'core.merge', {
        mode: 'combineByKey',
        key1: '{{ $json.id }}',
        key2: '{{ $json.id }}',
      });
      const mergeFlow = await createWorkflow(
        backend,
        'Local merge flow',
        [mergeTrigger, mergeCode, mergeGate, merge],
        [
          link('trigger', 'code'),
          link('code', 'gate'),
          link('gate', 'merge', 'true', 'input1'),
          link('gate', 'merge', 'false', 'input2'),
        ],
      );
      const mergeExecution = await runWorkflow(backend, mergeFlow, {});
      expect(mergeExecution.status, mergeExecution.error ?? '').toBe('success');
      const mergeStep = mergeExecution.steps.find((step) => step.nodeId === 'merge');
      expect(mergeStep?.output.main).toHaveLength(2);
      const merged = mergeStep?.output.main?.map((item) => item.json) ?? [];
      expect(merged.find((item) => item.id === 1)).toMatchObject({
        name: canary('merge-a'),
        role: 'billing',
      });
      expect(merged.find((item) => item.id === 3)).toMatchObject({ extra: canary('merge-b') });

      // Compare two lists by key.
      const compareItems = [
        { side: 'a', id: 1, name: canary('compare-a') },
        { side: 'a', id: 2, label: 'left' },
        { side: 'b', id: 2, label: 'right' },
        { side: 'b', id: 3, extra: canary('compare-b') },
      ];
      const compareTrigger = makeNode('trigger', 'trigger.manual', {});
      const compareCode = makeNode('code', 'core.code', {
        code: `return ${JSON.stringify(compareItems)};`,
      });
      const compareGate = makeNode('gate', 'logic.if', {
        conditions: [{ left: '{{ $json.side }}', operator: 'equals', right: 'a' }],
      });
      const compare = makeNode('compare', 'logic.compare', {
        key1: '{{ $json.id }}',
        key2: '{{ $json.id }}',
      });
      const compareFlow = await createWorkflow(
        backend,
        'Local compare flow',
        [compareTrigger, compareCode, compareGate, compare],
        [
          link('trigger', 'code'),
          link('code', 'gate'),
          link('gate', 'compare', 'true', 'input1'),
          link('gate', 'compare', 'false', 'input2'),
        ],
      );
      const compareExecution = await runWorkflow(backend, compareFlow, {});
      expect(compareExecution.status, compareExecution.error ?? '').toBe('success');
      const compareStep = compareExecution.steps.find((step) => step.nodeId === 'compare');
      expect((compareStep?.output.onlyInFirst ?? []).map((item) => item.json.id)).toEqual([1]);
      expect((compareStep?.output.same ?? []).map((item) => item.json.id)).toEqual([2]);
      expect((compareStep?.output.onlyInSecond ?? []).map((item) => item.json.id)).toEqual([3]);

      // Sub-workflow calls a second local workflow and passes canary data through.
      const childTrigger = makeNode('trigger', 'trigger.manual', {});
      const childSet = makeNode('child-set', 'core.set', {
        fields: [{ name: 'childOut', value: 'child:{{ $json.name }}' }],
        includeOtherFields: true,
      });
      const child = await createWorkflow(
        backend,
        'Local child workflow',
        [childTrigger, childSet],
        [link('trigger', 'child-set')],
      );
      const parentTrigger = makeNode('trigger', 'trigger.manual', {});
      const sub = makeNode('sub', 'core.subworkflow', { workflow: child.name, waitForResult: true });
      const parent = await createWorkflow(
        backend,
        'Local parent workflow',
        [parentTrigger, sub],
        [link('trigger', 'sub')],
      );
      const parentExecution = await runWorkflow(backend, parent, { name: canary('sub') });
      expect(parentExecution.status, parentExecution.error ?? '').toBe('success');
      expect(JSON.stringify(parentExecution.output)).toContain(`child:${canary('sub')}`);

      expect(fetchMock).not.toHaveBeenCalled();
      expectOnlyLocalStorage(traced);
    },
    30_000,
  );

  it(
    'runs webhook, form, chat, and schedule triggers in-process with zero fetch calls',
    async () => {
      const traced = trackingStorage({ keepValues: false });
      const backend = new BrowserBackend(traced.storage);
      const fetchMock = forbidNetwork();
      sequence += 1;
      const suffix = `${sequence}`;

      // Webhook + Respond.
      const hookPath = `pen-hook-${suffix}`;
      const webhookFlow = await createWorkflow(
        backend,
        'Local webhook respond flow',
        [
          makeNode('hook', 'trigger.webhook', {
            path: hookPath,
            method: 'POST',
            auth: 'none',
            sampleBody: '{}',
          }),
          makeNode('respond', 'core.respond', {
            statusCode: 201,
            headers: [{ name: 'X-Local-Test', value: 'yes' }],
            body: '{"ok":true,"echo":"{{ $json.body.note }}"}',
          }),
        ],
        [link('hook', 'respond')],
        true,
      );
      const hookResponse = (await backend.request('POST', `/api/webhooks/${hookPath}`, {
        note: canary('webhook'),
      })) as { ok: boolean; status: number; body: { ok: boolean; echo: string }; executionId: string };
      expect(hookResponse.ok).toBe(true);
      expect(hookResponse.status).toBe(201);
      expect(hookResponse.body.echo).toBe(canary('webhook'));
      const hookRun = (await backend.request('GET', `/api/executions/${hookResponse.executionId}`)) as {
        execution: Execution;
      };
      expect(hookRun.execution.mode).toBe('webhook');
      expect(hookRun.execution.status).toBe('success');
      expect(JSON.stringify(hookRun.execution.output)).toContain(canary('webhook'));
      expect(webhookFlow.active).toBe(true);

      // Form trigger.
      const formPath = `pen-form-${suffix}`;
      await createWorkflow(
        backend,
        'Local form flow',
        [
          makeNode('form', 'trigger.form', {
            path: formPath,
            title: 'Local pen form',
            fields: JSON.stringify([
              { name: 'email', label: 'Email', type: 'email', required: true },
              { name: 'note', label: 'Note', type: 'text', required: true },
            ]),
          }),
          makeNode('save', 'core.set', {
            fields: [{ name: 'saved', value: '{{ $json.body.note }}' }],
          }),
        ],
        [link('form', 'save')],
        true,
      );
      const formInfo = (await backend.request('GET', `/api/forms/${formPath}`)) as {
        form: { title: string };
      };
      expect(formInfo.form.title).toBe('Local pen form');
      const formSubmit = (await backend.request('POST', `/api/forms/${formPath}`, {
        email: 'ada@example.com',
        note: canary('form'),
      })) as { ok: boolean; executionId: string };
      expect(formSubmit.ok).toBe(true);
      const formRun = (await backend.request('GET', `/api/executions/${formSubmit.executionId}`)) as {
        execution: Execution;
      };
      expect(formRun.execution.mode).toBe('form');
      expect(formRun.execution.status).toBe('success');
      expect(JSON.stringify(formRun.execution.output)).toContain(canary('form'));

      // Chat trigger.
      const chatPath = `pen-chat-${suffix}`;
      await createWorkflow(
        backend,
        'Local chat flow',
        [
          makeNode('chat', 'trigger.chat', {
            path: chatPath,
            title: 'Local pen chat',
            greeting: 'Hello there',
          }),
          makeNode('reply', 'core.set', {
            fields: [{ name: 'reply', value: 'Echo {{ $json.message }}' }],
          }),
        ],
        [link('chat', 'reply')],
        true,
      );
      const chatInfo = (await backend.request('GET', `/api/chat/${chatPath}`)) as {
        chat: { title: string; greeting: string };
      };
      expect(chatInfo.chat).toMatchObject({ title: 'Local pen chat', greeting: 'Hello there' });
      const chatReply = (await backend.request('POST', `/api/chat/${chatPath}`, {
        message: canary('chat'),
      })) as { ok: boolean; reply: string; executionId: string };
      expect(chatReply.ok).toBe(true);
      expect(chatReply.reply).toContain(canary('chat'));
      const chatRun = (await backend.request('GET', `/api/executions/${chatReply.executionId}`)) as {
        execution: Execution;
      };
      expect(chatRun.execution.mode).toBe('chat');
      expect(chatRun.execution.status).toBe('success');

      // Schedule trigger through the local scheduler.
      const scheduleFlow = await createWorkflow(
        backend,
        'Local schedule flow',
        [
          makeNode('schedule', 'trigger.schedule', { frequency: 'minutes', interval: 1 }),
          makeNode('tick', 'core.set', {
            fields: [{ name: 'tick', value: canary('schedule') }],
          }),
        ],
        [link('schedule', 'tick')],
        true,
      );
      const t0 = new Date('2026-12-31T10:00:00.000Z');
      let now = t0;
      const scheduler = startBrowserScheduler({ manual: true, backend, now: () => now });
      try {
        await scheduler.tick();
        expect(
          backend.getStore().listExecutions({ workflowId: scheduleFlow.id, mode: 'schedule', limit: 10 }),
        ).toHaveLength(0);
        now = new Date(t0.getTime() + 61_000);
        await scheduler.tick();
        const scheduled = backend
          .getStore()
          .listExecutions({ workflowId: scheduleFlow.id, mode: 'schedule', limit: 10 });
        expect(scheduled).toHaveLength(1);
        const scheduledDetail = (await backend.request('GET', `/api/executions/${scheduled[0].id}`)) as {
          execution: Execution;
        };
        expect(scheduledDetail.execution.status).toBe('success');
        expect(JSON.stringify(scheduledDetail.execution.output)).toContain(canary('schedule'));
      } finally {
        scheduler.stop();
      }

      expect(fetchMock).not.toHaveBeenCalled();
      expectOnlyLocalStorage(traced);
      expect(traced.storage.getItem(STORAGE_KEY) ?? '').toContain(canary('schedule'));
    },
    30_000,
  );
});

describe('browser runtime storage, secrets, and logs', () => {
  it('persists work in one storage key, reloads it, and keeps another browser isolated', async () => {
    const traced = trackingStorage({ keepValues: true });
    const backend = new BrowserBackend(traced.storage);
    const fetchMock = forbidNetwork();

    const created = await createWorkflow(
      backend,
      'Local persistence flow',
      [
        makeNode('trigger', 'trigger.manual', {}),
        makeNode('step', 'core.set', { fields: [{ name: 'saved', value: '{{ $json.name }}' }] }),
      ],
      [link('trigger', 'step')],
    );
    const execution = await runWorkflow(backend, created, { name: canary('persist') });
    expect(execution.status, execution.error ?? '').toBe('success');

    expectOnlyLocalStorage(traced);
    const raw = traced.storage.getItem(STORAGE_KEY) ?? '';
    expect(raw).toContain('Local persistence flow');
    expect(raw).toContain(canary('persist'));

    // Reloading the same browser storage keeps workflows and runs.
    const reloaded = new BrowserBackend(traced.storage);
    const gotWorkflow = (await reloaded.request('GET', `/api/workflows/${created.id}`)) as {
      workflow: Workflow;
    };
    expect(gotWorkflow.workflow.name).toContain('Local persistence flow');
    const runs = (await reloaded.request('GET', `/api/workflows/${created.id}/executions`)) as {
      executions: Array<{ id: string }>;
    };
    expect(runs.executions.some((entry) => entry.id === execution.id)).toBe(true);
    const gotExecution = (await reloaded.request('GET', `/api/executions/${execution.id}`)) as {
      execution: Execution;
    };
    expect(JSON.stringify(gotExecution.execution.output)).toContain(canary('persist'));

    // New storage means a fresh browser: no workflows or runs leak across.
    const other = new BrowserBackend(memoryStorage());
    const otherWorkflows = (await other.request('GET', '/api/workflows')) as { workflows: Workflow[] };
    expect(otherWorkflows.workflows.some((entry) => entry.id === created.id)).toBe(false);
    expect(otherWorkflows.workflows.length).toBeGreaterThanOrEqual(2);
    const otherRuns = (await other.request('GET', '/api/executions')) as { executions: unknown[] };
    expect(JSON.stringify(otherRuns)).not.toContain(canary('persist'));
    expect(JSON.stringify(otherWorkflows)).not.toContain(canary('persist'));

    expect(fetchMock).not.toHaveBeenCalled();
    expectOnlyLocalStorage(traced);
  });

  it('redacts credentials and API keys from responses, exports, and audit logs', async () => {
    const traced = trackingStorage({ keepValues: true });
    const backend = new BrowserBackend(traced.storage);
    const fetchMock = forbidNetwork();
    const llmSecret = `sk-${CANARY}-llm-secret`;
    const typedHeaderSecret = `typed-${CANARY}-header-secret`;
    const typedQuerySecret = `query-${CANARY}-secret`;

    const aiCred = (await backend.request('POST', '/api/credentials', {
      name: 'Local LLM connection',
      type: 'ai-openai',
      data: { apiKey: llmSecret, baseUrl: 'https://llm.allowed.test/v1' },
    })) as { credential: CredentialMeta };
    expect(JSON.stringify(aiCred)).not.toContain(llmSecret);
    expect(aiCred.credential.hint).toBe('••••cret');

    const httpCred = (await backend.request('POST', '/api/credentials', {
      name: 'Local header connection',
      type: 'http',
      data: { headers: { Authorization: `Bearer ${typedHeaderSecret}` } },
    })) as { credential: CredentialMeta };
    expect(JSON.stringify(httpCred)).not.toContain(typedHeaderSecret);

    const credentialList = (await backend.request('GET', '/api/credentials')) as {
      credentials: CredentialMeta[];
    };
    expect(JSON.stringify(credentialList)).not.toContain(llmSecret);
    expect(JSON.stringify(credentialList)).not.toContain(typedHeaderSecret);
    expect(JSON.stringify(credentialList)).not.toContain('"data"');

    // Workflows reference saved connections, and one also has raw secret-looking fields.
    const workflow = await createWorkflow(
      backend,
      'Local export flow',
      [
        makeNode('trigger', 'trigger.manual', {}),
        makeNode('ai', 'ai.agent', {
          provider: 'openai',
          credentialId: aiCred.credential.id,
          model: 'local-model',
          prompt: 'Say hello',
        }),
        makeNode('http', 'core.http', {
          url: 'https://api.example.com/items',
          headers: [{ name: 'Authorization', value: `Bearer ${typedHeaderSecret}` }],
          query: [{ name: 'apiKey', value: typedQuerySecret }],
        }),
      ],
      [link('trigger', 'ai'), link('ai', 'http')],
    );

    // Run a local workflow that does not touch the network and confirm the saved secret stays out of responses.
    const localExecution = await runSingleNode(backend, 'core.set', {
      fields: [{ name: 'note', value: canary('local-run') }],
    });
    expect(localExecution.execution.status).toBe('success');
    const credentialResponse = JSON.stringify(
      await backend.request('GET', '/api/credentials'),
    );
    expect(credentialResponse).not.toContain(llmSecret);
    expect(credentialResponse).not.toContain(typedHeaderSecret);

    // Exports never contain saved credentials or typed secret header/query values.
    for (const format of ['terressamation', 'n8n'] as const) {
      const prepared = prepareWorkflowExport(workflow, format);
      expect(prepared.json, `${format} export`).not.toContain(llmSecret);
      expect(prepared.json, `${format} export`).not.toContain(typedHeaderSecret);
      expect(prepared.json, `${format} export`).not.toContain(typedQuerySecret);
    }

    // API key plaintext is shown once and never stored or listed again.
    const createdKey = (await backend.request('POST', '/api/api-keys', {
      name: 'Local pen script',
    })) as { key: string; meta: { id: string; prefix: string } };
    expect(createdKey.key).toMatch(/^trm_/);
    const keyList = (await backend.request('GET', '/api/api-keys')) as { keys: unknown[] };
    expect(JSON.stringify(keyList)).not.toContain(createdKey.key);
    expect(keyList.keys).toHaveLength(1);

    expectOnlyLocalStorage(traced);
    const raw = traced.storage.getItem(STORAGE_KEY) ?? '';
    // Local storage is plaintext by design for saved connections (documented), but never stores raw API keys.
    expect(raw).toContain(llmSecret);
    expect(raw).not.toContain(createdKey.key);
    const state = JSON.parse(raw) as {
      apiKeys: Array<{ meta: { prefix: string }; hash: string }>;
      credentials: Array<{ meta: Record<string, unknown>; data: Record<string, unknown> }>;
    };
    expect(state.apiKeys).toHaveLength(1);
    expect(state.apiKeys[0].hash).toMatch(/^[0-9a-f]{64}$/);
    expect(state.apiKeys[0].meta).not.toHaveProperty('key');
    expect(state.credentials).toHaveLength(2);
    expect(JSON.stringify(state.credentials.map((entry) => entry.meta))).not.toContain(llmSecret);

    // V1 API works with the one-time key and its responses never include the key itself.
    const v1 = (await backend.request('GET', '/api/v1/workflows', undefined, {
      headers: { Authorization: `Bearer ${createdKey.key}` },
    })) as { workflows: Workflow[] };
    expect(v1.workflows.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(v1)).not.toContain(createdKey.key);

    // Audit log records names and fixed summaries only: no node payloads, keys, or connection secrets.
    const audit = (await backend.request('GET', '/api/audit-log')) as { entries: unknown[] };
    const auditText = JSON.stringify(audit);
    expect(audit.entries.length).toBeGreaterThan(0);
    for (const secret of [CANARY, llmSecret, typedHeaderSecret, typedQuerySecret, createdKey.key]) {
      expect(auditText, `audit log must not contain ${secret.slice(0, 12)}…`).not.toContain(secret);
    }

    // Reload keeps saved connections and key hashes in the same local storage.
    const reloaded = new BrowserBackend(traced.storage);
    const reloadedCreds = (await reloaded.request('GET', '/api/credentials')) as {
      credentials: CredentialMeta[];
    };
    expect(reloadedCreds.credentials).toHaveLength(2);
    expect(JSON.stringify(reloadedCreds)).not.toContain(llmSecret);
    const reloadedKeys = (await reloaded.request('GET', '/api/api-keys')) as { keys: unknown[] };
    expect(reloadedKeys.keys).toHaveLength(1);
    expect(JSON.stringify(reloadedKeys)).not.toContain(createdKey.key);

    expect(fetchMock).not.toHaveBeenCalled();
    expectOnlyLocalStorage(traced);
  });

  it('redacts webhook log secrets and keeps audit logs free of request payloads', async () => {
    const traced = trackingStorage({ keepValues: true });
    const backend = new BrowserBackend(traced.storage);
    const fetchMock = forbidNetwork();
    sequence += 1;
    const suffix = `${sequence}`;
    const hookPath = `pen-redact-${suffix}`;
    const hookToken = `hook-${CANARY}-auth`;
    const bearerValue = `Bearer req-${CANARY}-bearer`;
    const cookieValue = `session=${CANARY}-cookie`;
    const passwordValue = `pw-${CANARY}-secret`;
    const nestedKeyValue = `key-${CANARY}-secret`;
    const querySecret = `query-${CANARY}-secret`;

    const workflow = await createWorkflow(
      backend,
      'Local redact flow',
      [
        makeNode('hook', 'trigger.webhook', {
          path: hookPath,
          method: 'POST',
          auth: 'header',
          authHeader: 'X-Hook-Secret',
          authToken: hookToken,
          sampleBody: '{}',
        }),
        makeNode('step', 'core.set', { fields: [{ name: 'seen', value: '{{ $json.body.note }}' }] }),
      ],
      [link('hook', 'step')],
      true,
    );
    expect(workflow.active).toBe(true);

    const response = (await backend.request(
      'POST',
      `/api/webhooks/${hookPath}?token=${encodeURIComponent(querySecret)}&name=Ada`,
      {
        note: canary('webhook-note'),
        password: passwordValue,
        nested: { apiKey: nestedKeyValue, safe: canary('nested-safe') },
      },
      {
        headers: {
          Authorization: bearerValue,
          Cookie: cookieValue,
          'X-Hook-Secret': hookToken,
        },
      },
    )) as { ok: boolean; executionId: string };
    expect(response.ok).toBe(true);

    const log = (await backend.request('GET', '/api/webhook-log')) as {
      entries: Array<{
        path: string;
        headers: Record<string, string>;
        query: Record<string, string>;
        body: Record<string, unknown>;
      }>;
    };
    const entry = log.entries.find((item) => item.path === hookPath);
    expect(entry).toBeTruthy();
    expect(entry?.headers.authorization).toBe('[redacted]');
    expect(entry?.headers.cookie).toBe('[redacted]');
    expect(entry?.headers['x-hook-secret']).toBe('[redacted]');
    expect(entry?.query.token).toBe('[redacted]');
    expect(entry?.query.name).toBe('Ada');
    expect(entry?.body.password).toBe('[redacted]');
    expect((entry?.body.nested as Record<string, unknown>).apiKey).toBe('[redacted]');
    expect((entry?.body.nested as Record<string, unknown>).safe).toBe(canary('nested-safe'));
    expect(entry?.body.note).toBe(canary('webhook-note'));
    const logText = JSON.stringify(log);
    for (const secret of [hookToken, bearerValue, cookieValue, passwordValue, nestedKeyValue, querySecret]) {
      expect(logText).not.toContain(secret);
    }

    // The execution record keeps the workflow output locally, and the public response only has the run id.
    const run = (await backend.request('GET', `/api/executions/${response.executionId}`)) as {
      execution: Execution;
    };
    expect(run.execution.status).toBe('success');
    expect(JSON.stringify(run.execution.output)).toContain(canary('webhook-note'));
    expect(JSON.stringify(response)).not.toContain(canary('webhook-note'));

    // Audit log never includes workflow payloads, request bodies, or secrets.
    const audit = (await backend.request('GET', '/api/audit-log')) as { entries: unknown[] };
    const auditText = JSON.stringify(audit);
    expect(audit.entries.length).toBeGreaterThan(0);
    for (const secret of [
      CANARY,
      hookToken,
      bearerValue,
      cookieValue,
      passwordValue,
      nestedKeyValue,
      querySecret,
    ]) {
      expect(auditText, `audit log must not contain ${secret.slice(0, 12)}…`).not.toContain(secret);
    }

    expect(fetchMock).not.toHaveBeenCalled();
    expectOnlyLocalStorage(traced);
    expect(traced.storage.getItem(STORAGE_KEY) ?? '').toContain(hookPath);
  });
});

function fetchCalls(mock: ReturnType<typeof vi.fn>): Array<[string, RequestInit | undefined]> {
  return mock.mock.calls as unknown as Array<[string, RequestInit | undefined]>;
}

function headerValue(init: RequestInit | undefined, name: string): string {
  const headers = init?.headers;
  if (!headers) return '';
  if (headers instanceof Headers) return headers.get(name) ?? '';
  if (Array.isArray(headers)) {
    const entry = headers.find(([key]) => key.toLowerCase() === name.toLowerCase());
    return entry?.[1] ?? '';
  }
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find((item) => item.toLowerCase() === name.toLowerCase());
  return key ? record[key] : '';
}

describe('explicit network nodes only reach their configured targets', () => {
  it('sends HTTP, GraphQL, Web Reader, Slack, and Discord calls only to configured URLs', async () => {
    const traced = trackingStorage({ keepValues: false });
    const backend = new BrowserBackend(traced.storage);
    const httpUrl = 'https://api.allowed.test/collect';
    const graphqlUrl = 'https://api.allowed.test/graphql';
    const readerUrl = 'https://pages.allowed.test/doc';
    const slackUrl = 'https://hooks.slack.test/services/T/B/X';
    const discordUrl = 'https://discord.allowed.test/api/webhooks/1/token';
    const fetchMock = stubFetch(async (input) => {
      const url = String(input);
      if (url === httpUrl) return jsonResponse({ ok: true });
      if (url === graphqlUrl) return jsonResponse({ data: { viewer: { id: '1', name: 'Ada' } } });
      if (url === readerUrl) {
        return new Response(`<html><body><p>${canary('reader')}</p></body></html>`, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (url === slackUrl) return new Response('ok', { status: 200 });
      if (url === discordUrl) return jsonResponse({ ok: true });
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    const httpRun = await runSingleNode(
      backend,
      'core.http',
      {
        method: 'POST',
        url: httpUrl,
        headers: [],
        query: [],
        bodyType: 'json',
        body: JSON.stringify({ note: '{{ $json.note }}' }),
        credentialId: '',
        timeout: 20,
      },
      { note: canary('http') },
    );
    expect(httpRun.execution.status, httpRun.execution.error ?? '').toBe('success');
    expect(JSON.stringify(httpRun.execution.output)).toContain('"ok":true');

    const gqlRun = await runSingleNode(
      backend,
      'core.graphql',
      {
        url: graphqlUrl,
        query: 'query Viewer { viewer { id name } }',
        variables: '{"note":"{{ $json.note }}"}',
        headers: [],
        credentialId: '',
        timeout: 20,
      },
      { note: canary('graphql') },
    );
    expect(gqlRun.execution.status, gqlRun.execution.error ?? '').toBe('success');
    expect(JSON.stringify(gqlRun.execution.output)).toContain('Ada');

    const readerRun = await runSingleNode(
      backend,
      'core.webReader',
      { url: readerUrl, maxChars: 1000 },
      { note: canary('web-reader') },
    );
    expect(readerRun.execution.status, readerRun.execution.error ?? '').toBe('success');
    expect(JSON.stringify(readerRun.execution.output)).toContain(canary('reader'));

    const slackRun = await runSingleNode(
      backend,
      'action.slack',
      { webhookUrl: slackUrl, message: 'Alert {{ $json.note }}' },
      { note: canary('slack') },
    );
    expect(slackRun.execution.status, slackRun.execution.error ?? '').toBe('success');

    const discordRun = await runSingleNode(
      backend,
      'action.discord',
      { webhookUrl: discordUrl, content: 'Notice {{ $json.note }}', username: '' },
      { note: canary('discord') },
    );
    expect(discordRun.execution.status, discordRun.execution.error ?? '').toBe('success');

    const calls = fetchCalls(fetchMock);
    expect(calls).toHaveLength(5);
    expect(calls.map(([url]) => url)).toEqual([httpUrl, graphqlUrl, readerUrl, slackUrl, discordUrl]);
    expect(calls[0][1]?.method).toBe('POST');
    expect(String(calls[0][1]?.body)).toContain(canary('http'));
    expect(String(calls[1][1]?.body)).toContain(canary('graphql'));
    expect(String(calls[3][1]?.body)).toContain(canary('slack'));
    expect(String(calls[4][1]?.body)).toContain(canary('discord'));

    expectOnlyLocalStorage(traced);
  });

  it('sends custom API, integration, and non-demo AI calls only to their configured hosts', async () => {
    const traced = trackingStorage({ keepValues: true });
    const backend = new BrowserBackend(traced.storage);
    const customUrl = 'https://custom.allowed.test/echo/alpha?q=lookup';
    const openMeteoUrl = 'https://api.open-meteo.com/v1/forecast?latitude=40.7128&longitude=-74.006';
    const llmBase = 'https://llm.allowed.test/v1';
    const chatUrl = `${llmBase}/chat/completions`;
    const modelsUrl = `${llmBase}/models`;
    const llmSecret = `sk-${CANARY}-network-secret`;
    const customToken = `custom-${CANARY}-token`;
    const fetchMock = stubFetch(async (input) => {
      const url = String(input);
      if (url === customUrl) {
        return jsonResponse({
          result: { items: [{ echo: canary('custom-reply'), received: true }] },
        });
      }
      if (url.startsWith('https://api.open-meteo.com/v1/forecast?')) {
        return jsonResponse({ current_weather: { temperature: 12.5 } });
      }
      if (url === chatUrl) {
        return jsonResponse({ choices: [{ message: { content: `LLM reply ${canary('llm-reply')}` } }] });
      }
      if (url === modelsUrl) return jsonResponse({ data: [{ id: 'local-model' }] });
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    // Custom API node definition and workflow node.
    const createdCustom = (await backend.request('POST', '/api/custom-nodes', {
      id: 'local-echo',
      name: 'Local Echo API',
      description: 'Local echo test',
      method: 'POST',
      url: 'https://custom.allowed.test/echo/{tag}',
      headers: '{"X-Trace":"{trace}"}',
      query: '{"q":"{search}"}',
      body: '{"note":"{{ $json.note }}"}',
      contentType: 'json',
      auth: 'bearer',
      authHeader: 'X-API-Key',
      resultKey: 'result.items',
      fields: [
        { key: 'tag', label: 'Tag', type: 'text', defaultValue: 'alpha' },
        { key: 'trace', label: 'Trace', type: 'text', defaultValue: 't1' },
        { key: 'search', label: 'Search', type: 'text', defaultValue: 'lookup' },
      ],
    })) as { node: CustomNodeDef };
    expect(createdCustom.node.id).toBe('local-echo');
    const customTrigger = makeNode('trigger', 'trigger.manual', {});
    const customNode: WorkflowNode = {
      id: 'custom-step',
      type: 'custom.local-echo',
      name: 'Custom echo',
      position: { x: 300, y: 80 },
      config: { tag: 'alpha', trace: 't-1', search: 'lookup', token: customToken },
      customDef: createdCustom.node,
    };
    const customFlow = await createWorkflow(
      backend,
      'Local custom flow',
      [customTrigger, customNode],
      [link('trigger', 'custom-step')],
    );
    const customRun = await runWorkflow(backend, customFlow, { note: canary('custom-request') });
    expect(customRun.status, customRun.error ?? '').toBe('success');
    expect(JSON.stringify(customRun.output)).toContain(canary('custom-reply'));

    // Integration node (Open-Meteo, no key).
    const integrationRun = await runSingleNode(
      backend,
      'app.open-meteo',
      { operation: 'currentWeather', credentialId: '', latitude: '40.7128', longitude: '-74.006' },
      { name: canary('integration') },
    );
    expect(integrationRun.execution.status, integrationRun.execution.error ?? '').toBe('success');
    expect(JSON.stringify(integrationRun.execution.output)).toContain('current_weather');

    // Non-demo AI node with a saved OpenAI-compatible connection.
    const credential = (await backend.request('POST', '/api/credentials', {
      name: 'Local LLM',
      type: 'ai-openai',
      data: { apiKey: llmSecret, baseUrl: llmBase },
    })) as { credential: CredentialMeta };
    expect(JSON.stringify(credential)).not.toContain(llmSecret);
    const llmRun = await runSingleNode(
      backend,
      'ai.agent',
      {
        provider: 'openai',
        credentialId: credential.credential.id,
        model: 'local-model',
        systemPrompt: 'Be short.',
        prompt: 'Answer about {{ $json.message }}',
        outputField: 'reply',
      },
      { message: canary('llm-request') },
    );
    expect(llmRun.execution.status, llmRun.execution.error ?? '').toBe('success');
    expect(JSON.stringify(llmRun.execution.output)).toContain(canary('llm-reply'));
    expect(JSON.stringify(llmRun.execution)).not.toContain(llmSecret);

    // Model discovery uses the configured base URL only.
    const models = (await backend.request('POST', '/api/ai/models', {
      provider: 'openai',
      credentialId: credential.credential.id,
    })) as { models: string[] };
    expect(models.models).toContain('local-model');
    expect(JSON.stringify(models)).not.toContain(llmSecret);

    const calls = fetchCalls(fetchMock);
    expect(calls).toHaveLength(4);
    expect(calls[0][0]).toBe(customUrl);
    expect(String(calls[0][1]?.body)).toContain(canary('custom-request'));
    expect(headerValue(calls[0][1], 'authorization')).toBe(`Bearer ${customToken}`);
    expect(headerValue(calls[0][1], 'x-trace')).toBe('t-1');
    expect(calls[1][0].startsWith('https://api.open-meteo.com/v1/forecast?')).toBe(true);
    expect(calls[1][0]).not.toContain(CANARY);
    expect(calls[2][0]).toBe(chatUrl);
    expect(headerValue(calls[2][1], 'authorization')).toBe(`Bearer ${llmSecret}`);
    expect(String(calls[2][1]?.body)).toContain(canary('llm-request'));
    expect(calls[3][0]).toBe(modelsUrl);
    expect(headerValue(calls[3][1], 'authorization')).toBe(`Bearer ${llmSecret}`);

    expectOnlyLocalStorage(traced);
    const raw = traced.storage.getItem(STORAGE_KEY) ?? '';
    expect(raw).toContain(llmSecret);
    expect(raw).toContain(customToken);
  });

  it('blocks metadata, loopback, and private targets before any fetch call', async () => {
    const traced = trackingStorage({ keepValues: false });
    const backend = new BrowserBackend(traced.storage);
    const fetchMock = forbidNetwork();
    const blockedHttpUrls = [
      'http://169.254.169.254/latest/meta-data/',
      'http://127.0.0.1:3001/api/workflows',
      'http://localhost:11434/api/chat',
      'http://metadata.google.internal/computeMetadata/v1/',
      'http://[::1]/',
      'http://10.0.0.8/private',
      'http://192.168.1.20/private',
      'http://172.16.0.5/private',
      'http://100.100.100.200/latest/meta-data/',
    ];
    for (const url of blockedHttpUrls) {
      const { execution } = await runSingleNode(
        backend,
        'core.http',
        { method: 'GET', url, headers: [], query: [], credentialId: '', timeout: 5 },
        { note: canary('blocked-http') },
      );
      expect(execution.status, url).toBe('error');
      expect(execution.error ?? '', url).toMatch(/Blocked outbound request/i);
    }

    const gql = await runSingleNode(backend, 'core.graphql', {
      url: 'http://169.254.169.254/graphql',
      query: '{ __typename }',
      variables: '{}',
      headers: [],
      credentialId: '',
      timeout: 5,
    });
    expect(gql.execution.status).toBe('error');
    expect(gql.execution.error ?? '').toMatch(/Blocked outbound request/i);

    const slack = await runSingleNode(backend, 'action.slack', {
      webhookUrl: 'http://169.254.169.254/latest/meta-data/',
      message: 'Blocked',
    });
    expect(slack.execution.status).toBe('error');
    expect(slack.execution.error ?? '').toMatch(/Blocked outbound request/i);

    // Custom API node pointed at metadata.
    const blockedCustom = (await backend.request('POST', '/api/custom-nodes', {
      id: 'blocked-custom',
      name: 'Blocked custom',
      method: 'GET',
      url: 'http://169.254.169.254/latest/meta-data/',
      auth: 'none',
      fields: [],
    })) as { node: CustomNodeDef };
    const customTrigger = makeNode('trigger', 'trigger.manual', {});
    const customNode: WorkflowNode = {
      id: 'custom-blocked',
      type: 'custom.blocked-custom',
      name: 'Blocked custom',
      position: { x: 300, y: 80 },
      config: {},
      customDef: blockedCustom.node,
    };
    const customFlow = await createWorkflow(
      backend,
      'Local blocked custom flow',
      [customTrigger, customNode],
      [link('trigger', 'custom-blocked')],
    );
    const customRun = await runWorkflow(backend, customFlow, { note: canary('blocked-custom') });
    expect(customRun.status).toBe('error');
    expect(customRun.error ?? '').toMatch(/Blocked outbound request/i);

    // Non-demo AI connection pointed at metadata and loopback.
    for (const baseUrl of ['http://169.254.169.254/v1', 'http://127.0.0.1:11434/v1']) {
      const secret = `sk-${CANARY}-blocked-secret`;
      const credential = (await backend.request('POST', '/api/credentials', {
        name: `Blocked LLM ${baseUrl}`,
        type: 'ai-openai',
        data: { apiKey: secret, baseUrl },
      })) as { credential: CredentialMeta };
      const { execution } = await runSingleNode(
        backend,
        'ai.agent',
        {
          provider: 'openai',
          credentialId: credential.credential.id,
          model: 'blocked-model',
          prompt: 'Hello {{ $json.message }}',
        },
        { message: canary('blocked-ai') },
      );
      expect(execution.status, baseUrl).toBe('error');
      expect(execution.error ?? '', baseUrl).toMatch(/Blocked outbound request/i);
      expect(JSON.stringify(execution)).not.toContain(secret);
    }

    expect(fetchMock).not.toHaveBeenCalled();
    expectOnlyLocalStorage(traced);
    expect(traced.storage.getItem(STORAGE_KEY) ?? '').not.toContain('blocked-customSSRF');
  });
});

async function expectBrowserError(promise: Promise<unknown>, status: number): Promise<BrowserRequestError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(BrowserRequestError);
    const requestError = error as BrowserRequestError;
    expect(requestError.status).toBe(status);
    return requestError;
  }
  throw new Error('Expected the browser request to fail.');
}

describe('error and log boundaries', () => {
  it('keeps failed-run input local and failures out of audit, key, and public responses', async () => {
    const traced = trackingStorage({ keepValues: true });
    const backend = new BrowserBackend(traced.storage);
    const fetchMock = forbidNetwork();
    const failureCanary = canary('failure');

    const failureFlow = await createWorkflow(
      backend,
      'Local failure boundary',
      [
        makeNode('trigger', 'trigger.manual', {}),
        makeNode('stop', 'core.stopError', { message: 'Stopped for {{ $json.name }}' }),
      ],
      [link('trigger', 'stop')],
    );
    const failed = await runWorkflow(backend, failureFlow, { name: failureCanary });
    expect(failed.status).toBe('error');
    expect(failed.error).toContain(failureCanary);

    // The studio run record keeps the canary locally, and the dashboard can open it.
    const stored = (await backend.request('GET', `/api/executions/${failed.id}`)) as {
      execution: Execution;
    };
    expect(stored.execution.status).toBe('error');
    expect(JSON.stringify(stored.execution)).toContain(failureCanary);

    // Schema failures name the path and rule, not the private value.
    const schemaCanary = canary('schema-secret');
    const schemaRun = await runSingleNode(
      backend,
      'core.jsonSchema',
      {
        value: '{{ $json }}',
        schema: JSON.stringify({ type: 'object', required: ['name'] }),
        failOnInvalid: true,
      },
      { secret: schemaCanary },
    );
    expect(schemaRun.execution.status).toBe('error');
    expect(schemaRun.execution.error ?? '').toMatch(/JSON Schema check failed/);
    expect(schemaRun.execution.error ?? '').not.toContain(schemaCanary);

    // A failing public form gets a generic message and no payload echo.
    sequence += 1;
    const formPath = `pen-fail-${sequence}`;
    const formEmail = `fail-${CANARY}@example.com`;
    await createWorkflow(
      backend,
      'Local failing form',
      [
        makeNode('form', 'trigger.form', {
          path: formPath,
          fields: JSON.stringify([{ name: 'email', label: 'Email', type: 'email', required: true }]),
        }),
        makeNode('stop', 'core.stopError', { message: 'Form failed for {{ $json.body.email }}' }),
      ],
      [link('form', 'stop')],
      true,
    );
    const formError = await expectBrowserError(
      backend.request('POST', `/api/forms/${formPath}`, { email: formEmail }),
      500,
    );
    expect(formError.message).toBe('The form could not be processed.');
    expect(formError.message).not.toContain(formEmail);
    expect(formError.executionId).toBeTruthy();
    const formRun = (await backend.request('GET', `/api/executions/${formError.executionId}`)) as {
      execution: Execution;
    };
    expect(formRun.execution.status).toBe('error');
    expect(formRun.execution.error).toContain(formEmail);

    // Audit log, credential list, API key list, and webhook log stay free of failed-run data.
    const audit = (await backend.request('GET', '/api/audit-log')) as { entries: unknown[] };
    const auditText = JSON.stringify(audit);
    expect(audit.entries.length).toBeGreaterThan(0);
    for (const value of [failureCanary, schemaCanary, formEmail]) {
      expect(auditText, `audit log must not contain ${value.slice(0, 12)}…`).not.toContain(value);
    }
    expect(
      JSON.stringify(await backend.request('GET', '/api/credentials')),
    ).not.toContain(failureCanary);
    expect(
      JSON.stringify(await backend.request('GET', '/api/api-keys')),
    ).not.toContain(failureCanary);
    const webhookLog = (await backend.request('GET', '/api/webhook-log')) as { entries: unknown[] };
    expect(webhookLog.entries).toEqual([]);

    expect(fetchMock).not.toHaveBeenCalled();
    expectOnlyLocalStorage(traced);
    const raw = traced.storage.getItem(STORAGE_KEY) ?? '';
    expect(raw).toContain(failureCanary);
    expect(raw).toContain(schemaCanary);
    expect(raw).toContain(formEmail);
  });
});
