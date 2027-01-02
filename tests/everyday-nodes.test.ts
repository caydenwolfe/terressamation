import { describe, expect, it } from 'vitest';
import type { Item, Workflow, WorkflowEdge, WorkflowNode } from '../shared/types';
import { describeNode, getNodeType, matchesNodeSearch, NODE_TYPES } from '../shared/catalog';
import { getNodeDoc } from '../shared/node-docs';
import { runWorkflow } from '../server/engine';

let sequence = 0;

function makeNode(type: string, name: string, config: Record<string, unknown> = {}): WorkflowNode {
  const def = getNodeType(type);
  if (!def) throw new Error(`Test helper: unknown node type ${type}`);
  sequence += 1;
  return {
    id: `n${sequence}`,
    type,
    name,
    position: { x: sequence * 260, y: 80 },
    config: { ...structuredClone(def.defaults), ...config },
  };
}

function link(source: WorkflowNode, target: WorkflowNode): WorkflowEdge {
  sequence += 1;
  return { id: `e${sequence}`, source: source.id, target: target.id, sourceHandle: 'main', targetHandle: 'main' };
}

function makeWorkflow(name: string, nodes: WorkflowNode[], edges: WorkflowEdge[]): Workflow {
  return {
    id: 'wf_everyday',
    name,
    description: '',
    nodes,
    edges,
    active: false,
    tags: [],
    settings: { errorMode: 'stop' },
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
  };
}

const EVERYDAY_TYPES = [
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
];

async function runSingle(
  type: string,
  config: Record<string, unknown>,
  payload: Record<string, unknown> = {},
): Promise<ReturnType<typeof runWorkflow>> {
  const trigger = makeNode('trigger.manual', 'Start', { samplePayload: JSON.stringify(payload) });
  const node = makeNode(type, 'Step', config);
  const execution = await runWorkflow(makeWorkflow(type, [trigger, node], [link(trigger, node)]));
  return execution;
}

function outputJson(execution: Awaited<ReturnType<typeof runWorkflow>>): Record<string, unknown> {
  const nodeId = execution.steps[execution.steps.length - 1]?.nodeId;
  const step = execution.steps.find((entry) => entry.nodeId === nodeId);
  return (step?.output?.main?.[0]?.json ?? {}) as Record<string, unknown>;
}

describe('everyday helper nodes', () => {
  it('registers all everyday nodes with docs, summaries, and search support', () => {
    const types = NODE_TYPES.map((def) => def.type);
    for (const type of EVERYDAY_TYPES) {
      expect(types).toContain(type);
      expect(getNodeDoc(type), `docs for ${type}`).toBeTruthy();
      const def = getNodeType(type)!;
      const logic = type === 'logic.pick';
      expect(def.category).toBe(logic ? 'logic' : 'core');
      expect(getNodeDoc(type)?.group).toBe(logic ? 'Logic' : 'Core');
      const summary = describeNode(makeNode(type, 'Step'));
      expect(summary.length).toBeGreaterThan(1);
      expect(summary.length).toBeLessThanOrEqual(80);
    }
    expect(describeNode(makeNode('logic.pick', 'Pick'))).toBe('Pick 1 random item');
    expect(describeNode(makeNode('logic.pick', 'Pick', { count: 3, unique: false }))).toBe('Pick 3 random items (repeats)');
    expect(describeNode(makeNode('core.units', 'Units', { value: '350', preset: 'f-to-c' }))).toContain('f-to-c');
    expect(describeNode(makeNode('core.dateDiff', 'Days'))).toContain('Days from');
    expect(describeNode(makeNode('core.timeZone', 'Zones'))).toBe('America/New_York → Europe/Paris');
    expect(describeNode(makeNode('core.recipeScale', 'Recipe'))).toBe('4 → 6 servings');
    expect(describeNode(makeNode('core.cleanText', 'Clean', { operation: 'titleCase' }))).toContain('Title Case');
    expect(describeNode(makeNode('core.tally', 'Tally', { max: 5 }))).toContain('top 5');
    expect(matchesNodeSearch(getNodeType('logic.pick')!, 'random')).toBe(true);
    expect(matchesNodeSearch(getNodeType('core.units')!, 'fahrenheit')).toBe(true);
    expect(matchesNodeSearch(getNodeType('core.dateDiff')!, 'countdown')).toBe(true);
    expect(matchesNodeSearch(getNodeType('core.timeZone')!, 'time zone')).toBe(true);
    expect(matchesNodeSearch(getNodeType('core.extractInfo')!, 'email')).toBe(true);
    expect(matchesNodeSearch(getNodeType('core.priceCalc')!, 'tip')).toBe(true);
    expect(matchesNodeSearch(getNodeType('core.recipeScale')!, 'servings')).toBe(true);
    expect(matchesNodeSearch(getNodeType('core.cleanText')!, 'title case')).toBe(true);
    expect(matchesNodeSearch(getNodeType('core.textStats')!, 'word count')).toBe(true);
    expect(matchesNodeSearch(getNodeType('core.tally')!, 'tally')).toBe(true);
  });

  it('picks repeatable random items without repeats', async () => {
    const build = async () => {
      const trigger = makeNode('trigger.manual', 'Start', { samplePayload: '{}' });
      const code = makeNode('core.code', 'Candidates', {
        code: "return ['pasta', 'tacos', 'soup', 'salad'].map((choice) => ({ choice }));",
      });
      const pick = makeNode('logic.pick', 'Pick', { count: 2, unique: true, seed: 'everyday' });
      return runWorkflow(makeWorkflow('Pick', [trigger, code, pick], [link(trigger, code), link(code, pick)]));
    };
    const first = await build();
    expect(first.status, first.error).toBe('success');
    const pickStep = first.steps.find((entry) => entry.nodeType === 'logic.pick');
    const picked = (pickStep?.output?.main ?? []).map((item: Item) => item.json.choice);
    expect(picked).toHaveLength(2);
    expect(new Set(picked).size).toBe(2);
    for (const choice of picked) expect(['pasta', 'tacos', 'soup', 'salad']).toContain(choice);
    const second = await build();
    const secondStep = second.steps.find((entry) => entry.nodeType === 'logic.pick');
    expect((secondStep?.output?.main ?? []).map((item: Item) => item.json.choice)).toEqual(picked);
  });

  it('converts units and scales recipes with readable fractions', async () => {
    const units = await runSingle(
      'core.units',
      { value: '{{ $json.value }}', preset: 'f-to-c', decimals: 1, outputField: 'temp' },
      { value: 350 },
    );
    expect(units.status, units.error).toBe('success');
    expect(outputJson(units)).toMatchObject({ temp: 176.7, unit: '°C' });

    const cups = await runSingle(
      'core.units',
      { value: '{{ $json.value }}', preset: 'cups-to-ml', decimals: 0, outputField: 'ml' },
      { value: 2 },
    );
    expect(outputJson(cups)).toMatchObject({ ml: 473, unit: 'ml' });

    const collision = await runSingle(
      'core.units',
      { value: '350', preset: 'f-to-c', decimals: 0, outputField: 'unit' },
    );
    expect(outputJson(collision).unit).toBe(177);

    const recipe = await runSingle(
      'core.recipeScale',
      { ingredients: '{{ $json.ingredients }}', fromServings: 2, toServings: 3, outputField: 'scaled' },
      { ingredients: '1 1/2 cups flour\n2 eggs\nsalt to taste' },
    );
    expect(recipe.status, recipe.error).toBe('success');
    expect(outputJson(recipe).scaled).toBe('2 1/4 cups flour\n3 eggs\nsalt to taste');
  });

  it('counts days, converts time zones, and converts dates', async () => {
    const diff = await runSingle(
      'core.dateDiff',
      { from: '{{ $json.at }}', to: '{{ $json.dueDate }}', timezone: 'UTC', outputField: 'days' },
      { at: '2027-01-02T12:00:00Z', dueDate: '2027-01-20T12:00:00Z' },
    );
    expect(diff.status, diff.error).toBe('success');
    expect(outputJson(diff).days).toEqual({ days: 18, businessDays: 13, label: 'in 18 days' });

    const zone = await runSingle(
      'core.timeZone',
      {
        value: '{{ $json.at }}',
        fromZone: 'America/New_York',
        toZone: 'Europe/Paris',
        format: 'YYYY-MM-DD HH:mm',
        outputField: 'local',
      },
      { at: '2027-03-10T15:00' },
    );
    expect(zone.status, zone.error).toBe('success');
    expect(outputJson(zone).local).toBe('2027-03-10 21:00');
  });

  it('applies discount, tax, tip, and a bill split', async () => {
    const execution = await runSingle(
      'core.priceCalc',
      { amount: '{{ $json.amount }}', discountPercent: 10, taxPercent: 8, tipPercent: 20, people: 4, outputField: 'bill' },
      { amount: '$80' },
    );
    expect(execution.status, execution.error).toBe('success');
    expect(outputJson(execution).bill).toEqual({
      amount: 80,
      discount: 8,
      tax: 5.76,
      tip: 14.4,
      total: 92.16,
      perPerson: 23.04,
      people: 4,
    });
  });

  it('finds details in text, tidies text, counts text, and tallies values', async () => {
    const emails = await runSingle(
      'core.extractInfo',
      { text: '{{ $json.text }}', find: 'emails', outputField: 'found' },
      { text: 'Write to Ada at ada@example.com or ada@example.com again.' },
    );
    expect(emails.status, emails.error).toBe('success');
    expect(outputJson(emails).found).toEqual(['ada@example.com']);

    const links = await runSingle(
      'core.extractInfo',
      { text: '{{ $json.text }}', find: 'links', outputField: 'found' },
      { text: 'See https://example.com/a and (https://example.com/b).' },
    );
    expect(outputJson(links).found).toEqual(['https://example.com/a', 'https://example.com/b']);

    const phones = await runSingle(
      'core.extractInfo',
      { text: '{{ $json.text }}', find: 'phones', outputField: 'found' },
      { text: 'Call +1 555 010 2030 about invoice $12.50 due 2027-01-20.' },
    );
    expect(outputJson(phones).found).toEqual(['+1 555 010 2030']);

    const amounts = await runSingle(
      'core.extractInfo',
      { text: '{{ $json.text }}', find: 'amounts', outputField: 'found' },
      { text: 'Invoice total $12.50 and 30 EUR.' },
    );
    expect(outputJson(amounts).found).toEqual(['$12.50', '30 EUR']);

    const dates = await runSingle(
      'core.extractInfo',
      { text: '{{ $json.text }}', find: 'dates', outputField: 'found' },
      { text: 'Due 2027-01-20 or 3/14/2027.' },
    );
    expect(outputJson(dates).found).toEqual(['2027-01-20', '3/14/2027']);

    const title = await runSingle(
      'core.cleanText',
      { operation: 'titleCase', text: '{{ $json.text }}', outputField: 'cleaned' },
      { text: '  the quick brown fox jumps over the lazy dog  ' },
    );
    expect(outputJson(title).cleaned).toBe('The Quick Brown Fox Jumps Over the Lazy Dog');

    const slug = await runSingle(
      'core.cleanText',
      { operation: 'slug', text: '{{ $json.text }}', outputField: 'cleaned' },
      { text: 'Café Déjà Vu!' },
    );
    expect(outputJson(slug).cleaned).toBe('cafe-deja-vu');

    const stats = await runSingle(
      'core.textStats',
      { text: '{{ $json.text }}', outputField: 'stats' },
      { text: 'One two three. Four five!\n\nSecond paragraph here.' },
    );
    expect(outputJson(stats).stats).toMatchObject({
      words: 8,
      sentences: 3,
      paragraphs: 2,
      readingMinutes: 1,
    });

    const tally = await runSingle(
      'core.tally',
      { field: '{{ $json.items }}', ignoreCase: true, max: 5 },
      { items: ['Milk', 'milk', 'eggs', 'bread', 'milk'] },
    );
    expect(tally.status, tally.error).toBe('success');
    expect(tally.output.map((item) => item.json)).toEqual([
      { value: 'Milk', count: 3, percent: 60 },
      { value: 'eggs', count: 1, percent: 20 },
      { value: 'bread', count: 1, percent: 20 },
    ]);

    const all = await runSingle(
      'core.tally',
      { field: '{{ $json.items }}', ignoreCase: false, max: 0 },
      { items: ['a', 'A', 'b', 'c', 'd'] },
    );
    expect(all.output).toHaveLength(5);
  });

  it('stops with clear errors for invalid input', async () => {
    const cases: [string, Record<string, unknown>, Record<string, unknown>, RegExp][] = [
      ['logic.pick', { count: 0 }, {}, /Count must be a whole number/],
      ['core.units', { preset: 'c-to-k', value: '10' }, {}, /does not know the conversion/],
      ['core.dateDiff', { from: 'not a date', to: '2027-01-02' }, {}, /not a valid date/],
      ['core.timeZone', { value: '2027-01-02 10:00', fromZone: 'UTC', toZone: 'Mars/Base' }, {}, /not valid/],
      ['core.extractInfo', { text: 'hello', find: 'morse' }, {}, /Unknown Find Details type/],
      ['core.priceCalc', { amount: '-5' }, {}, /cannot be negative/],
      ['core.recipeScale', { ingredients: '2 eggs', fromServings: 0, toServings: 4 }, {}, /greater than 0/],
      ['core.recipeScale', { ingredients: '2 eggs', fromServings: 'two', toServings: 4 }, {}, /greater than 0/],
      ['core.cleanText', { operation: 'shout', text: 'hi' }, {}, /Unknown Tidy Text operation/],
    ];
    for (const [type, config, payload, pattern] of cases) {
      const execution = await runSingle(type, config, payload);
      expect(execution.status, type).toBe('error');
      expect(execution.error ?? '', type).toMatch(pattern);
    }
  });
});
