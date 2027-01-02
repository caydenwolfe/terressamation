import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  AI_PROVIDER_OPTIONS,
  CATEGORY_META,
  CATEGORY_ORDER,
  CONDITION_OPERATORS,
  NODE_TYPES,
  NODE_TYPE_MAP,
  createNode,
  defaultConfigFor,
  describeNode,
  getNodeType,
  matchesNodeSearch,
  newId,
  nextNodeName,
  providerLabel,
} from '../shared/catalog';
import {
  TEMPLATES,
  blankWorkflow,
  getTemplate,
  instantiateTemplate,
} from '../shared/templates';
import { describeSchedule, getNextScheduleRun, type ScheduleConfig } from '../shared/schedule';
import { ApiError, api, errorMessage } from '../src/lib/api';
import type { FieldDef, NodeTypeDef } from '../shared/types';

const FIELD_TYPES = new Set([
  'text',
  'textarea',
  'number',
  'select',
  'boolean',
  'json',
  'code',
  'keyvalue',
  'conditions',
  'credential',
]);

const AI_NODE_TYPES = [
  'ai.agent',
  'ai.summarize',
  'ai.classify',
  'ai.extract',
  'ai.sentiment',
  'ai.translate',
];

const REQUIRED_NODE_TYPES = [
  'trigger.manual',
  'trigger.webhook',
  'trigger.schedule',
  'trigger.form',
  'trigger.chat',
  ...AI_NODE_TYPES,
  'core.dateTime',
  'core.crypto',
  'core.csv',
  'core.subworkflow',
  'core.respond',
  'logic.if',
  'logic.filter',
  'logic.switch',
  'logic.noop',
  'logic.chance',
  'ai.route',
  'ai.knowledge',
  'ai.safety',
  'core.webReader',
  'core.template',
  'logic.errorCheck',
  'logic.compare',
  'logic.waitUntil',
  'logic.lookup',
  'logic.timeWindow',
  'logic.topPerGroup',
  'logic.firstValue',
  'logic.pick',
  'core.units',
  'core.dateDiff',
  'core.timeZone',
  'core.extractInfo',
  'core.priceCalc',
  'core.recipeScale',
  'core.cleanText',
  'core.textStats',
  'core.tally',
  'core.http',
  'core.set',
  'core.code',
  'core.merge',
  'core.wait',
  'core.splitOut',
  'core.aggregate',
  'core.limit',
  'core.sort',
  'core.dedupe',
  'core.json',
  'action.slack',
  'action.discord',
];

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

/** Pull the shorthand keys out of an object literal in a TSX icon map. */
function objectKeysFrom(source: string, marker: string): Set<string> {
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`Marker not found: ${marker}`);
  const open = source.indexOf('{', start);
  if (open === -1) throw new Error(`Opening brace not found for: ${marker}`);
  let depth = 0;
  let close = -1;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        close = index;
        break;
      }
    }
  }
  if (close === -1) throw new Error(`Closing brace not found for: ${marker}`);
  const body = source.slice(open + 1, close);
  const keys = new Set<string>();
  for (const line of body.split(/\r?\n/)) {
    const withoutComment = line.replace(/\/\/.*$/, '').trim();
    const match = /^([A-Za-z_$][\w$]*)\s*,?$/.exec(withoutComment);
    if (match) {
      keys.add(match[1]);
      continue;
    }
    const pair = /^([A-Za-z_$][\w$]*)\s*:/.exec(withoutComment);
    if (pair) keys.add(pair[1]);
  }
  return keys;
}

function hasCycle(nodes: { id: string }[], edges: { source: string; target: string }[]): boolean {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    adjacency.set(edge.source, [...(adjacency.get(edge.source) ?? []), edge.target]);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return true;
    if (visited.has(id)) return false;
    visiting.add(id);
    for (const next of adjacency.get(id) ?? []) {
      if (visit(next)) return true;
    }
    visiting.delete(id);
    visited.add(id);
    return false;
  };
  return nodes.some((node) => visit(node.id));
}

describe('node catalog integrity', () => {
  it('contains all required workflow building blocks and categories', () => {
    expect(NODE_TYPES.length).toBeGreaterThanOrEqual(REQUIRED_NODE_TYPES.length);
    const types = new Set(NODE_TYPES.map((def) => def.type));
    for (const required of REQUIRED_NODE_TYPES) expect(types.has(required), `missing ${required}`).toBe(true);
    expect(NODE_TYPE_MAP).toEqual(Object.fromEntries(NODE_TYPES.map((def) => [def.type, def])));
    expect(new Set(NODE_TYPES.map((def) => def.type)).size).toBe(NODE_TYPES.length);
    expect(CATEGORY_ORDER.length).toBe(6);
    for (const category of CATEGORY_ORDER) {
      expect(NODE_TYPES.some((def) => def.category === category), `empty category ${category}`).toBe(true);
      expect(CATEGORY_META[category].label.length).toBeGreaterThan(1);
    }
    for (const def of NODE_TYPES) {
      expect(CATEGORY_ORDER).toContain(def.category);
    }
    expect(CONDITION_OPERATORS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(CONDITION_OPERATORS.map((op) => op.value)).size).toBe(CONDITION_OPERATORS.length);
  });

  it('has complete metadata, valid ports, and sane trigger wiring', () => {
    for (const def of NODE_TYPES) {
      expect(def.label.trim().length, def.type).toBeGreaterThan(1);
      expect(def.description.trim().length, def.type).toBeGreaterThan(8);
      expect(def.icon.trim().length, def.type).toBeGreaterThan(1);
      expect(def.accent.trim().length, def.type).toBeGreaterThan(1);
      expect(Array.isArray(def.fields), def.type).toBe(true);
      expect(def.defaults && typeof def.defaults === 'object', def.type).toBe(true);

      expect(new Set(def.inputs.map((port) => port.id)).size, `${def.type} duplicate input handles`).toBe(def.inputs.length);
      expect(new Set(def.outputs.map((port) => port.id)).size, `${def.type} duplicate output handles`).toBe(def.outputs.length);
      for (const port of [...def.inputs, ...def.outputs]) {
        expect(port.id.trim().length, `${def.type} empty port id`).toBeGreaterThan(0);
        expect(port.label.trim().length, `${def.type} empty port label`).toBeGreaterThan(0);
      }

      if (def.trigger) {
        expect(def.inputs.length, `${def.type} trigger must not accept inputs`).toBe(0);
        expect(def.outputs.length, `${def.type} trigger needs an output`).toBeGreaterThanOrEqual(1);
      } else {
        expect(def.inputs.length, `${def.type} needs an input`).toBeGreaterThanOrEqual(1);
        expect(def.outputs.length, `${def.type} needs an output`).toBeGreaterThanOrEqual(1);
      }
    }
    expect(NODE_TYPES.filter((def) => def.trigger).map((def) => def.type)).toEqual([
      'trigger.manual',
      'trigger.webhook',
      'trigger.schedule',
      'trigger.form',
      'trigger.chat',
    ]);
  });

  it('defines valid, defaulted fields for every node', () => {
    for (const def of NODE_TYPES) {
      const keys = def.fields.map((field) => field.key);
      expect(new Set(keys).size, `${def.type} duplicate field keys`).toBe(keys.length);
      for (const field of def.fields) {
        expect(field.key.trim().length, def.type).toBeGreaterThan(0);
        expect(field.label.trim().length, `${def.type}.${field.key} label`).toBeGreaterThan(0);
        expect(FIELD_TYPES.has(field.type), `${def.type}.${field.key} type ${field.type}`).toBe(true);
        // Every editable field either ships a default in config or has a fallback value.
        const hasDefault = Object.prototype.hasOwnProperty.call(def.defaults, field.key);
        const hasFallback = field.defaultValue !== undefined;
        expect(hasDefault || hasFallback, `${def.type}.${field.key} has no default`).toBe(true);
        if (hasDefault) {
          // Nullable is fine; undefined is not a usable default.
          expect(def.defaults[field.key], `${def.type}.${field.key} default is undefined`).not.toBeUndefined();
        }
        if (field.type === 'select') {
          expect(Array.isArray(field.options), `${def.type}.${field.key} select lacks options`).toBe(true);
          const options = field.options ?? [];
          expect(options.length, `${def.type}.${field.key} select has no options`).toBeGreaterThan(0);
          expect(new Set(options.map((option) => option.value)).size, `${def.type}.${field.key} duplicate option values`).toBe(options.length);
          for (const option of options) {
            expect(typeof option.value, `${def.type}.${field.key} option value`).toBe('string');
            expect(option.label.trim().length, `${def.type}.${field.key} option label`).toBeGreaterThan(0);
          }
          if (hasDefault && field.defaultValue === undefined) {
            expect(options.some((option) => option.value === def.defaults[field.key]), `${def.type}.${field.key} default not in options`).toBe(true);
          }
        }
        if (field.showIf) {
          expect(keys, `${def.type}.${field.key} showIf references missing field ${field.showIf.key}`).toContain(field.showIf.key);
          expect(Array.isArray(field.showIf.equals) || Array.isArray(field.showIf.notEquals)).toBe(true);
        }
        if (field.required) expect(typeof field.label).toBe('string');
      }
    }
  });

  it('gives every AI node a provider, model settings, and output field', () => {
    const providerValues = AI_PROVIDER_OPTIONS.map((option) => option.value);
    expect(providerValues).toEqual(expect.arrayContaining(['demo', 'ollama', 'openai', 'horde']));
    for (const type of AI_NODE_TYPES) {
      const def = getNodeType(type);
      expect(def, type).toBeDefined();
      const byKey = new Map<string, FieldDef>((def?.fields ?? []).map((field) => [field.key, field]));
      expect(def?.category, type).toBe('ai');
      expect(byKey.has('provider'), `${type} provider field`).toBe(true);
      expect(byKey.has('outputField'), `${type} outputField`).toBe(true);
      expect(byKey.has('credentialId'), `${type} credentialId field`).toBe(true);
      expect(byKey.get('provider')?.type, `${type} provider type`).toBe('select');
      expect((byKey.get('provider')?.options ?? []).map((option) => option.value)).toEqual(
        expect.arrayContaining(providerValues),
      );
      expect(def?.defaults.provider, `${type} defaults.provider`).toBe('demo');
      expect(def?.defaults.outputField, `${type} defaults.outputField`).toBeTruthy();
      expect(byKey.get('credentialId')?.credentialKind).toBe('ai');
    }
  });

  it('creates independent nodes and default configs', () => {
    const first = createNode('trigger.webhook', { x: 10, y: 20 });
    const second = createNode('trigger.webhook', { x: 30, y: 40 });
    expect(first.type).toBe('trigger.webhook');
    expect(first.position).toEqual({ x: 10, y: 20 });
    expect(first.config.path).toMatch(/^hook-[a-z0-9]+$/);
    expect(second.config.path).not.toBe(first.config.path);
    first.config.path = 'mutated';
    expect(defaultConfigFor('trigger.webhook').path).not.toBe('mutated');
    expect(getNodeType('nope')).toBeUndefined();
    expect(() => createNode('nope')).toThrow(/Unknown node type/);

    const ai = createNode('ai.agent', { x: 0, y: 0 }, { name: 'Custom name' });
    expect(ai.name).toBe('Custom name');
    expect(ai.config.provider).toBe('demo');
    ai.config.prompt = 'changed';
    expect(defaultConfigFor('ai.agent').prompt).not.toBe('changed');

    expect(nextNodeName('AI Agent', [])).toBe('AI Agent');
    expect(nextNodeName('AI Agent', [{ name: 'AI Agent' }])).toBe('AI Agent 2');
    expect(nextNodeName('AI Agent', [{ name: 'AI Agent' }, { name: 'AI Agent 2' }])).toBe('AI Agent 3');
    expect(newId('wf')).toMatch(/^wf_[a-z0-9]+$/);
    expect(newId('wf')).not.toBe(newId('wf'));
    expect(providerLabel('demo')).toBe('Demo AI');
    expect(providerLabel('ollama')).toBe('Ollama');
  });

  it('describes every node type without empty summaries', () => {
    for (const def of NODE_TYPES) {
      const node = createNode(def.type, { x: 0, y: 0 });
      const summary = describeNode(node);
      expect(typeof summary, def.type).toBe('string');
      expect(summary.trim().length, `${def.type} summary`).toBeGreaterThan(1);
      expect(summary.length, `${def.type} summary too long`).toBeLessThanOrEqual(80);
    }
    expect(describeNode(createNode('trigger.schedule', { x: 0, y: 0 }, { config: { frequency: 'hours', interval: 2 } }))).toBe('Every 2 hours');
    expect(describeNode(createNode('logic.if', { x: 0, y: 0 }))).toContain('equals');
    expect(describeNode(createNode('core.http', { x: 0, y: 0 }))).toMatch(/^GET /);
  });

  it('searches nodes by label, description, and alias', () => {
    const webhook = getNodeType('trigger.webhook') as NodeTypeDef;
    const agent = getNodeType('ai.agent') as NodeTypeDef;
    expect(matchesNodeSearch(webhook, '')).toBe(true);
    expect(matchesNodeSearch(webhook, 'webhook')).toBe(true);
    expect(matchesNodeSearch(webhook, 'endpoint')).toBe(true);
    expect(matchesNodeSearch(webhook, '  API   POST ')).toBe(true);
    expect(matchesNodeSearch(agent, 'llm')).toBe(true);
    expect(matchesNodeSearch(agent, 'ollama')).toBe(true);
    expect(matchesNodeSearch(agent, 'zzzz-no-match')).toBe(false);
  });

  it('keeps every catalog icon mapped in both icon registries', () => {
    const flowSource = readSource('src/builder/FlowNode.tsx');
    const homeIconsSource = readSource('src/components/home/icons.tsx');
    const flowKeys = objectKeysFrom(flowSource, 'export const NODE_ICONS');
    const homeKeys = objectKeysFrom(homeIconsSource, 'const ICONS');
    const catalogIcons = [...new Set(NODE_TYPES.map((def) => def.icon))];
    for (const icon of catalogIcons) {
      expect(flowKeys.has(icon), `FlowNode NODE_ICONS missing ${icon}`).toBe(true);
      expect(homeKeys.has(icon), `home icons ICONS missing ${icon}`).toBe(true);
    }
    for (const template of TEMPLATES) {
      expect(homeKeys.has(template.icon), `home icons ICONS missing template icon ${template.icon}`).toBe(true);
    }
  });
});

describe('template integrity', () => {
  it('ships unique, runnable-looking blueprints', () => {
    expect(TEMPLATES.length).toBeGreaterThanOrEqual(6);
    expect(new Set(TEMPLATES.map((template) => template.id)).size).toBe(TEMPLATES.length);
    expect(new Set(TEMPLATES.map((template) => template.name)).size).toBe(TEMPLATES.length);
    expect(TEMPLATES.filter((template) => template.featured).length).toBeGreaterThanOrEqual(3);
    expect(TEMPLATES.some((template) => template.id === 'lead-qualifier')).toBe(true);
    expect(TEMPLATES.some((template) => template.id === 'support-triage')).toBe(true);
    expect(getTemplate('lead-qualifier')?.name).toBe('AI Lead Qualifier');
    expect(getTemplate('does-not-exist')).toBeUndefined();
  });

  it('has valid nodes, edges, handles, and acyclic graphs in every template', () => {
    for (const template of TEMPLATES) {
      const ids = template.nodes.map((node) => node.id);
      const flowNodes = template.nodes.filter((node) => node.type !== 'core.note');
      expect(new Set(ids).size, `${template.id} duplicate node ids`).toBe(ids.length);
      expect(new Set(template.edges.map((edge) => edge.id)).size, `${template.id} duplicate edge ids`).toBe(template.edges.length);
      expect(flowNodes.length, `${template.id} needs steps`).toBeGreaterThanOrEqual(3);
      expect(template.edges.length, `${template.id} needs connections`).toBeGreaterThanOrEqual(flowNodes.length - 1);
      expect(flowNodes.some((node) => getNodeType(node.type)?.trigger), `${template.id} has no trigger`).toBe(true);
      expect(template.prompts?.length ?? 0, `${template.id} needs a starter prompt`).toBeGreaterThan(0);
      expect(template.category.trim().length).toBeGreaterThan(1);
      expect(template.description.trim().length).toBeGreaterThan(15);

      const byId = new Map(template.nodes.map((node) => [node.id, node]));
      for (const node of template.nodes) {
        const def = getNodeType(node.type);
        expect(def, `${template.id}/${node.id} unknown type ${node.type}`).toBeDefined();
        expect(node.name.trim().length, `${template.id}/${node.id} empty name`).toBeGreaterThan(0);
        expect(Number.isFinite(node.position.x) && Number.isFinite(node.position.y), `${template.id}/${node.id} position`).toBe(true);
        expect(node.config && typeof node.config === 'object', `${template.id}/${node.id} config`).toBe(true);
        expect(describeNode(node).trim().length, `${template.id}/${node.id} summary`).toBeGreaterThan(1);
        // Unknown extra config keys are suspicious in hand-authored templates.
        const allowed = new Set(def?.fields.map((field) => field.key));
        for (const key of Object.keys(node.config)) {
          expect(allowed.has(key), `${template.id}/${node.id} has unknown config key ${key}`).toBe(true);
        }
      }

      for (const edge of template.edges) {
        const source = byId.get(edge.source);
        const target = byId.get(edge.target);
        expect(source, `${template.id}/${edge.id} missing source`).toBeDefined();
        expect(target, `${template.id}/${edge.id} missing target`).toBeDefined();
        expect(edge.source, `${template.id}/${edge.id} self-loop`).not.toBe(edge.target);
        const sourceDef = source ? getNodeType(source.type) : undefined;
        const targetDef = target ? getNodeType(target.type) : undefined;
        if (edge.sourceHandle != null) {
          expect(
            sourceDef?.outputs.some((port) => port.id === edge.sourceHandle),
            `${template.id}/${edge.id} invalid source handle ${edge.sourceHandle}`,
          ).toBe(true);
        } else {
          expect(sourceDef?.outputs.length, `${template.id}/${edge.id} source has no output`).toBeGreaterThan(0);
        }
        if (edge.targetHandle != null) {
          expect(
            targetDef?.inputs.some((port) => port.id === edge.targetHandle),
            `${template.id}/${edge.id} invalid target handle ${edge.targetHandle}`,
          ).toBe(true);
        } else {
          expect(targetDef?.inputs.length, `${template.id}/${edge.id} target has no input`).toBeGreaterThan(0);
        }
      }

      expect(hasCycle(template.nodes, template.edges), `${template.id} contains a cycle`).toBe(false);
    }
  });

  it('instantiates independent workflows and blank drafts', () => {
    const template = getTemplate('lead-qualifier')!;
    const before = JSON.stringify(template.nodes);
    const a = instantiateTemplate(template, 'wf_test_a', '2026-01-01T00:00:00.000Z');
    const b = instantiateTemplate(template, 'wf_test_b', '2026-01-01T00:00:00.000Z');
    expect(a.id).toBe('wf_test_a');
    expect(a.name).toBe(template.name);
    expect(a.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect(a.updatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(a.active).toBe(false);
    expect(a.edges).not.toBe(template.edges);
    a.nodes[0].name = 'Changed only in copy';
    a.edges.pop();
    expect(b.nodes[0].name).toBe(template.nodes[0].name);
    expect(b.edges.length).toBe(template.edges.length);
    expect(JSON.stringify(template.nodes)).toBe(before);
    expect(a.nodes.every((node) => getNodeType(node.type))).toBe(true);

    const blank = blankWorkflow('wf_blank', '2026-01-01T00:00:00.000Z');
    expect(blank.id).toBe('wf_blank');
    expect(blank.nodes).toHaveLength(1);
    expect(blank.nodes[0].type).toBe('trigger.manual');
    expect(blank.edges).toEqual([]);
    expect(blank.active).toBe(false);
  });
});

describe('schedule helpers', () => {
  const base = new Date(2026, 0, 5, 8, 15, 0, 0);

  it('adds interval minutes and hours without mutating the input', () => {
    const snapshot = base.getTime();
    const in15 = getNextScheduleRun({}, base);
    expect(in15.getTime() - base.getTime()).toBe(15 * 60_000);
    expect(base.getTime()).toBe(snapshot);
    expect(getNextScheduleRun({ frequency: 'minutes', interval: 5 }, base).getTime() - base.getTime()).toBe(5 * 60_000);
    expect(getNextScheduleRun({ frequency: 'hours', interval: 2 }, base).getTime() - base.getTime()).toBe(2 * 3_600_000);
    // Numeric strings are accepted because form values can arrive as text.
    expect(getNextScheduleRun({ frequency: 'hours', interval: '3' as unknown as number }, base).getTime() - base.getTime()).toBe(3 * 3_600_000);
  });

  it('falls back to 15 minutes for invalid intervals', () => {
    for (const interval of [0, -10, Number.NaN, 'nope' as unknown as number]) {
      const next = getNextScheduleRun({ frequency: 'minutes', interval }, base);
      expect(next.getTime() - base.getTime()).toBe(15 * 60_000);
    }
    // Invalid intervals fall back to 15 of the selected unit (15 hours here).
    expect(getNextScheduleRun({ frequency: 'hours', interval: 0 }, base).getTime() - base.getTime()).toBe(15 * 3_600_000);
  });

  it('computes the next daily run strictly after the given time', () => {
    const before = getNextScheduleRun({ frequency: 'daily', atTime: '09:30' }, base);
    expect([before.getFullYear(), before.getMonth(), before.getDate(), before.getHours(), before.getMinutes()]).toEqual([2026, 0, 5, 9, 30]);
    expect(before.getSeconds()).toBe(0);

    const later = new Date(2026, 0, 5, 10, 0, 0, 0);
    const nextDay = getNextScheduleRun({ frequency: 'daily', atTime: '09:30' }, later);
    expect([nextDay.getMonth(), nextDay.getDate(), nextDay.getHours(), nextDay.getMinutes()]).toEqual([0, 6, 9, 30]);

    const exactly = new Date(2026, 0, 5, 9, 30, 0, 0);
    const afterExact = getNextScheduleRun({ frequency: 'daily', atTime: '09:30' }, exactly);
    expect(afterExact.getTime()).toBeGreaterThan(exactly.getTime());
    expect([afterExact.getDate(), afterExact.getHours(), afterExact.getMinutes()]).toEqual([6, 9, 30]);
  });

  it('describes schedules in plain language', () => {
    const cases: [ScheduleConfig, string][] = [
      [{}, 'Every 15 minutes'],
      [{ frequency: 'minutes', interval: 1 }, 'Every 1 minute'],
      [{ frequency: 'minutes', interval: 5 }, 'Every 5 minutes'],
      [{ frequency: 'hours', interval: 1 }, 'Every 1 hour'],
      [{ frequency: 'hours', interval: 4 }, 'Every 4 hours'],
      [{ frequency: 'daily', atTime: '08:00' }, 'Daily at 08:00'],
    ];
    for (const [config, expected] of cases) expect(describeSchedule(config)).toBe(expected);
  });
});

describe('api client surface', () => {
  it('exposes every route helper the UI depends on', () => {
    const expected = [
      'health',
      'listWorkflows',
      'getWorkflow',
      'createWorkflow',
      'saveWorkflow',
      'deleteWorkflow',
      'duplicateWorkflow',
      'runWorkflow',
      'listWorkflowExecutions',
      'clearWorkflowExecutions',
      'listExecutions',
      'getExecution',
      'listCredentials',
      'createCredential',
      'deleteCredential',
      'testCredential',
    ];
    for (const key of expected) {
      expect(typeof (api as unknown as Record<string, unknown>)[key], `api.${key}`).toBe('function');
    }
    const apiError = new ApiError('nope');
    expect(apiError).toBeInstanceOf(Error);
    expect(apiError.status).toBe(0);
    expect(apiError.name).toBe('ApiError');
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage('plain')).toBe('plain');
    expect(errorMessage(null)).toBe('Something went wrong');
    expect(errorMessage(undefined)).toBe('Something went wrong');
  });

  it('encodes ids, sends JSON, and unwraps list responses', async () => {
    const originalFetch = globalThis.fetch;
    const calls: { url: string; method: string; body: unknown; contentType: string | null }[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const headers = new Headers(init?.headers ?? {});
      calls.push({
        url,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? JSON.parse(init.body) : null,
        contentType: headers.get('content-type'),
      });
      const pathname = url.split('?')[0];
      let payload: unknown = {};
      if (pathname === '/api/workflows') payload = { workflows: [{ id: 'wf_1' }] };
      else if (pathname === '/api/executions') payload = { executions: [] };
      else if (pathname.endsWith('/run')) payload = { execution: { id: 'exec_1', status: 'success' } };
      else if (pathname.startsWith('/api/workflows/')) payload = { workflow: { id: 'wf_1' } };
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const workflows = await api.listWorkflows();
      expect(workflows).toHaveLength(1);
      await api.getWorkflow('wf/with space');
      await api.runWorkflow('wf 1', { triggerData: { question: 42 } });
      await api.listExecutions({ workflowId: 'wf 1', status: 'success', q: 'hello world', limit: 5 });
      await api.listWorkflows();
    } finally {
      globalThis.fetch = originalFetch;
    }

    expect(calls[0].url).toBe('/api/workflows');
    expect(calls[1].url).toBe('/api/workflows/wf%2Fwith%20space');
    expect(calls[2].url).toBe('/api/workflows/wf%201/run');
    expect(calls[2].method).toBe('POST');
    expect(calls[2].contentType).toBe('application/json');
    expect(calls[2].body).toEqual({ triggerData: { question: 42 } });
    expect(calls[3].url).toBe('/api/executions?workflowId=wf+1&status=success&q=hello+world&limit=5');
    expect(calls[3].method).toBe('GET');
  });
});
