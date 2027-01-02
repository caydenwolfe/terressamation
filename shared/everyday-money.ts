/** Everyday price and tally helpers shared by the server and browser editions. */

const MAX_AMOUNT = 1e12;
const MAX_PERCENT = 100;
const MAX_PEOPLE = 10000;
const MAX_TALLY_VALUES = 100000;

function clip(value: unknown, max = 40): string {
  const text = String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function parseAmount(value: unknown): number {
  if (value === undefined || value === null) throw new Error('Amount is required.');
  let amount: number;
  if (typeof value === 'number') {
    amount = value;
  } else if (typeof value === 'string') {
    const text = value.trim();
    if (!text) throw new Error('Amount is required.');
    const cleaned = text.replace(/[$€£¥₹,\s]/g, '');
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(cleaned)) {
      throw new Error(`Amount "${clip(text)}" is not a number.`);
    }
    amount = Number(cleaned);
  } else {
    throw new Error(`Amount "${clip(value)}" is not a number.`);
  }
  if (!Number.isFinite(amount)) throw new Error('Amount must be a finite number.');
  if (amount < 0) throw new Error('Amount cannot be negative.');
  if (amount > MAX_AMOUNT) throw new Error('Amount is too large.');
  return amount;
}

function parsePercent(value: unknown, label: string): number {
  if (value === undefined || value === null || value === '') return 0;
  let percent: number;
  if (typeof value === 'number') {
    percent = value;
  } else if (typeof value === 'string') {
    const text = value.trim().replace(/%\s*$/, '').trim();
    if (!text) return 0;
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(text)) {
      throw new Error(`${label} "${clip(value)}" is not a number.`);
    }
    percent = Number(text);
  } else {
    throw new Error(`${label} "${clip(value)}" is not a number.`);
  }
  if (!Number.isFinite(percent)) throw new Error(`${label} must be a finite number.`);
  if (percent < 0 || percent > MAX_PERCENT) {
    throw new Error(`${label} must be between 0 and 100.`);
  }
  return percent;
}

function parsePeople(value: unknown): number {
  if (value === undefined || value === null || value === '') return 1;
  let people: number;
  if (typeof value === 'number') {
    people = value;
  } else if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return 1;
    if (!/^[+-]?\d+$/.test(text)) {
      throw new Error(`People must be a whole number between 1 and ${MAX_PEOPLE}.`);
    }
    people = Number(text);
  } else {
    throw new Error(`People must be a whole number between 1 and ${MAX_PEOPLE}.`);
  }
  if (!Number.isInteger(people) || people < 1 || people > MAX_PEOPLE) {
    throw new Error(`People must be a whole number between 1 and ${MAX_PEOPLE}.`);
  }
  return people;
}

export interface PriceBreakdown {
  amount: number;
  discount: number;
  tax: number;
  tip: number;
  total: number;
  perPerson: number;
  people: number;
}

/**
 * Apply a discount, tax, and tip to an amount, then split the total.
 * All money values are rounded to cents before the next step.
 */
export function computePrice(
  input: unknown,
  options: { discountPercent?: unknown; taxPercent?: unknown; tipPercent?: unknown; people?: unknown } = {},
): PriceBreakdown {
  const amount = round2(parseAmount(input));
  const discountPercent = parsePercent(options.discountPercent, 'Discount percent');
  const taxPercent = parsePercent(options.taxPercent, 'Tax percent');
  const tipPercent = parsePercent(options.tipPercent, 'Tip percent');
  const people = parsePeople(options.people);

  const discount = round2((amount * discountPercent) / 100);
  const taxable = round2(amount - discount);
  const tax = round2((taxable * taxPercent) / 100);
  const tip = round2((taxable * tipPercent) / 100);
  const total = round2(taxable + tax + tip);
  const perPerson = round2(total / people);

  return { amount, discount, tax, tip, total, perPerson, people };
}

export interface TallyEntry {
  value: string;
  count: number;
  percent: number;
}

/**
 * Count repeated values. Higher counts come first; ties keep first-appearance order.
 * Empty values are skipped. `max` above 0 keeps only that many groups.
 */
export function tallyValues(
  values: readonly unknown[],
  options: { ignoreCase?: boolean; max?: number } = {},
): TallyEntry[] {
  if (!Array.isArray(values)) throw new Error('Tally needs a list of values.');
  if (values.length > MAX_TALLY_VALUES) throw new Error('Tally list is too large.');
  const ignoreCase = options.ignoreCase !== false;
  const groups = new Map<string, { value: string; count: number }>();
  let total = 0;

  for (const raw of values) {
    if (raw === undefined || raw === null) continue;
    let display: string;
    if (typeof raw === 'string') {
      display = raw.trim();
    } else if (typeof raw === 'object') {
      try {
        display = (JSON.stringify(raw) ?? String(raw)).trim();
      } catch {
        display = String(raw).trim();
      }
    } else {
      display = String(raw).trim();
    }
    if (!display) continue;
    const key = ignoreCase ? display.toLowerCase() : display;
    const current = groups.get(key);
    if (current) current.count += 1;
    else groups.set(key, { value: display, count: 1 });
    total += 1;
  }

  const sorted = [...groups.values()].sort((a, b) => b.count - a.count);
  const rawMax = typeof options.max === 'number' && Number.isFinite(options.max) ? Math.floor(options.max) : 0;
  const kept = rawMax > 0 ? sorted.slice(0, rawMax) : sorted;
  return kept.map((entry) => ({
    value: entry.value,
    count: entry.count,
    percent: total > 0 ? Math.round((entry.count / total) * 1000) / 10 : 0,
  }));
}
