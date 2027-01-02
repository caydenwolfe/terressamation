/** Pure helpers for the Unit Converter and Recipe Scaler nodes. No network or Node-only APIs. */

export interface UnitConversion {
  result: number;
  fromUnit: string;
  toUnit: string;
}

interface UnitPreset {
  fromUnit: string;
  toUnit: string;
  convert: (value: number) => number;
}

const PRESETS: Record<string, UnitPreset> = {
  'f-to-c': { fromUnit: '°F', toUnit: '°C', convert: (v) => (v - 32) * (5 / 9) },
  'c-to-f': { fromUnit: '°C', toUnit: '°F', convert: (v) => v * (9 / 5) + 32 },
  'km-to-mi': { fromUnit: 'km', toUnit: 'miles', convert: (v) => v / 1.609344 },
  'mi-to-km': { fromUnit: 'miles', toUnit: 'km', convert: (v) => v * 1.609344 },
  'm-to-ft': { fromUnit: 'meters', toUnit: 'feet', convert: (v) => v / 0.3048 },
  'ft-to-m': { fromUnit: 'feet', toUnit: 'meters', convert: (v) => v * 0.3048 },
  'cm-to-in': { fromUnit: 'cm', toUnit: 'inches', convert: (v) => v / 2.54 },
  'in-to-cm': { fromUnit: 'inches', toUnit: 'cm', convert: (v) => v * 2.54 },
  'kg-to-lb': { fromUnit: 'kg', toUnit: 'pounds', convert: (v) => v / 0.45359237 },
  'lb-to-kg': { fromUnit: 'pounds', toUnit: 'kg', convert: (v) => v * 0.45359237 },
  'oz-to-g': { fromUnit: 'ounces', toUnit: 'grams', convert: (v) => v * 28.349523125 },
  'g-to-oz': { fromUnit: 'grams', toUnit: 'ounces', convert: (v) => v / 28.349523125 },
  'l-to-gal': { fromUnit: 'liters', toUnit: 'US gallons', convert: (v) => v / 3.785411784 },
  'gal-to-l': { fromUnit: 'US gallons', toUnit: 'liters', convert: (v) => v * 3.785411784 },
  'cups-to-ml': { fromUnit: 'US cups', toUnit: 'ml', convert: (v) => v * 236.5882365 },
  'ml-to-cups': { fromUnit: 'ml', toUnit: 'US cups', convert: (v) => v / 236.5882365 },
  'tbsp-to-ml': { fromUnit: 'tablespoons', toUnit: 'ml', convert: (v) => v * 14.7867648 },
  'tsp-to-ml': { fromUnit: 'teaspoons', toUnit: 'ml', convert: (v) => v * 4.92892159 },
  'ml-to-tbsp': { fromUnit: 'ml', toUnit: 'tablespoons', convert: (v) => v / 14.7867648 },
  'ml-to-tsp': { fromUnit: 'ml', toUnit: 'teaspoons', convert: (v) => v / 4.92892159 },
};

function parseNumberText(value: unknown, label: string): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error(`${label} is not a finite number.`);
    return value;
  }
  const raw = String(value ?? '').trim();
  const text = raw.replace(/[$,\s]/g, '');
  if (!text) throw new Error(`${label} needs a number.`);
  const n = Number(text);
  if (!Number.isFinite(n)) {
    throw new Error(`${label} could not read "${raw.slice(0, 40)}" as a number.`);
  }
  return n;
}

export function convertUnit(preset: string, value: unknown, decimals?: number): UnitConversion {
  const key = String(preset ?? '').trim();
  const entry = Object.prototype.hasOwnProperty.call(PRESETS, key) ? PRESETS[key] : undefined;
  if (!entry) throw new Error(`Unit Converter does not know the conversion "${key.slice(0, 40)}".`);
  const amount = parseNumberText(value, 'Unit Converter');
  const raw = entry.convert(amount);
  if (!Number.isFinite(raw)) throw new Error('Unit Converter result is not a finite number.');
  const digits =
    decimals === undefined || !Number.isFinite(decimals) ? 2 : Math.max(0, Math.min(6, Math.trunc(decimals)));
  const factor = 10 ** digits;
  const rounded = Math.round((raw + Number.EPSILON) * factor) / factor;
  return {
    result: Object.is(rounded, -0) ? 0 : rounded,
    fromUnit: entry.fromUnit,
    toUnit: entry.toUnit,
  };
}

const MAX_RECIPE_CHARS = 100_000;
const MAX_RECIPE_LINES = 500;
const MAX_SERVINGS = 100_000;

const UNICODE_FRACTIONS: Record<string, number> = {
  '½': 1 / 2,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '¼': 1 / 4,
  '¾': 3 / 4,
  '⅕': 1 / 5,
  '⅖': 2 / 5,
  '⅗': 3 / 5,
  '⅘': 4 / 5,
  '⅙': 1 / 6,
  '⅚': 5 / 6,
  '⅛': 1 / 8,
  '⅜': 3 / 8,
  '⅝': 5 / 8,
  '⅞': 7 / 8,
  '⅐': 1 / 7,
  '⅑': 1 / 9,
  '⅒': 1 / 10,
};

const UNICODE_FRACTION_CLASS = '[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞⅐⅑⅒]';
const WHOLE_UNICODE_RE = new RegExp(`^(\\d+)\\s*(${UNICODE_FRACTION_CLASS})`);

function parseServings(value: unknown, label: string): number {
  const raw = typeof value === 'string' ? value.trim().replace(/,/g, '') : value;
  if (raw === undefined || raw === null || raw === '') {
    throw new Error(`${label} is required. Enter a number like 4.`);
  }
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0 || n > MAX_SERVINGS) {
    throw new Error(`${label} must be greater than 0 and at most ${MAX_SERVINGS}.`);
  }
  return n;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function formatQuantity(value: number): string {
  if (!Number.isFinite(value)) return '';
  if (value < 0) return `-${formatQuantity(-value)}`;
  const nearestWhole = Math.round(value);
  if (Math.abs(value - nearestWhole) < 1e-9) return String(nearestWhole);
  const whole = Math.floor(value);
  const fraction = value - whole;
  let best: { n: number; d: number } | null = null;
  let bestDiff = Number.POSITIVE_INFINITY;
  for (const d of [2, 3, 4, 8, 16]) {
    for (let n = 1; n < d; n += 1) {
      const diff = Math.abs(fraction - n / d);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = { n, d };
      }
    }
  }
  if (best && bestDiff <= 0.01) {
    const divisor = gcd(best.n, best.d);
    const n = best.n / divisor;
    const d = best.d / divisor;
    if (whole === 0) return `${n}/${d}`;
    return `${whole} ${n}/${d}`;
  }
  const decimals = Number(value.toFixed(2));
  return String(decimals);
}

function parseLeadingQuantity(line: string): { value: number; length: number; offset: number } | null {
  const leading = /^\s*/.exec(line)?.[0].length ?? 0;
  const text = line.slice(leading);
  if (!text) return null;

  const mixed = /^(\d+)(?:[\s-]+)(\d+)\s*\/\s*(\d+)/.exec(text);
  if (mixed) {
    const denominator = Number(mixed[3]);
    if (denominator > 0) {
      return {
        value: Number(mixed[1]) + Number(mixed[2]) / denominator,
        length: mixed[0].length,
        offset: leading,
      };
    }
  }

  const wholeUnicode = WHOLE_UNICODE_RE.exec(text);
  if (wholeUnicode) {
    return {
      value: Number(wholeUnicode[1]) + UNICODE_FRACTIONS[wholeUnicode[2]],
      length: wholeUnicode[0].length,
      offset: leading,
    };
  }

  const simpleFraction = /^(\d+)\s*\/\s*(\d+)/.exec(text);
  if (simpleFraction) {
    const denominator = Number(simpleFraction[2]);
    if (denominator > 0) {
      return {
        value: Number(simpleFraction[1]) / denominator,
        length: simpleFraction[0].length,
        offset: leading,
      };
    }
  }

  if (UNICODE_FRACTIONS[text[0]] !== undefined) {
    return { value: UNICODE_FRACTIONS[text[0]], length: 1, offset: leading };
  }

  const number = /^(?:\d+\.\d+|\d+|\.\d+)/.exec(text);
  if (number) {
    return { value: Number(number[0]), length: number[0].length, offset: leading };
  }
  return null;
}

export function scaleRecipe(ingredients: unknown, fromServings: unknown, toServings: unknown): string {
  const from = parseServings(fromServings, 'Recipe Scaler starting servings');
  const to = parseServings(toServings, 'Recipe Scaler target servings');

  let text: string;
  if (Array.isArray(ingredients)) text = ingredients.map((entry) => String(entry ?? '')).join('\n');
  else if (ingredients === undefined || ingredients === null) text = '';
  else if (typeof ingredients === 'string') text = ingredients;
  else text = String(ingredients);

  if (text.length > MAX_RECIPE_CHARS) {
    throw new Error('Recipe text is too long. Keep it under 100,000 characters.');
  }

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let nonEmpty = 0;
  for (const line of lines) {
    if (line.trim()) nonEmpty += 1;
  }
  if (nonEmpty > MAX_RECIPE_LINES) {
    throw new Error(`Recipe text has too many lines. Keep it under ${MAX_RECIPE_LINES} lines.`);
  }

  const factor = to / from;
  const output = lines.map((rawLine) => {
    const line = rawLine.replace(/[ \t]+$/g, '');
    if (!line.trim()) return '';
    const quantity = parseLeadingQuantity(line);
    if (!quantity) return line;
    const afterIndex = quantity.offset + quantity.length;
    const nextChar = line[afterIndex];
    if (nextChar !== undefined && !/[\s(,.;]/.test(nextChar)) return line;
    const scaled = quantity.value * factor;
    if (!Number.isFinite(scaled)) {
      throw new Error('Recipe Scaler could not scale this quantity. Check the serving counts.');
    }
    const formatted = formatQuantity(scaled);
    return `${line.slice(0, quantity.offset)}${formatted}${line.slice(afterIndex)}`;
  });

  while (output.length > 0 && output[output.length - 1] === '') output.pop();
  return output.join('\n');
}
