import { describe, expect, it } from 'vitest';
import { computePrice, tallyValues } from '../shared/everyday-money';

describe('computePrice', () => {
  it('applies discount, tax, tip, and split in order', () => {
    expect(computePrice(80, { discountPercent: 10, taxPercent: 8, tipPercent: 20, people: 4 })).toEqual({
      amount: 80,
      discount: 8,
      tax: 5.76,
      tip: 14.4,
      total: 92.16,
      perPerson: 23.04,
      people: 4,
    });
  });

  it('parses currency text and percent text', () => {
    expect(
      computePrice('$1,234.50', { discountPercent: '10%', taxPercent: '0', tipPercent: 0, people: '2' }),
    ).toEqual({
      amount: 1234.5,
      discount: 123.45,
      tax: 0,
      tip: 0,
      total: 1111.05,
      perPerson: 555.53,
      people: 2,
    });
    expect(computePrice('€ 20', { tipPercent: 15, people: 1 })).toMatchObject({ tip: 3, total: 23, perPerson: 23 });
  });

  it('rounds money to cents without floating point artifacts', () => {
    const bill = computePrice(10.05, { taxPercent: 7.25, people: 3 });
    expect(bill.tax).toBe(0.73);
    expect(bill.total).toBe(10.78);
    expect(bill.perPerson).toBe(3.59);
    expect(computePrice(0.1 + 0.2, {})).toMatchObject({ amount: 0.3, total: 0.3 });
  });

  it('handles defaults and zero amounts', () => {
    expect(computePrice(50)).toEqual({
      amount: 50,
      discount: 0,
      tax: 0,
      tip: 0,
      total: 50,
      perPerson: 50,
      people: 1,
    });
    expect(computePrice(0, { discountPercent: 50, taxPercent: 10, tipPercent: 10, people: 2 })).toMatchObject({
      amount: 0,
      discount: 0,
      tax: 0,
      tip: 0,
      total: 0,
      perPerson: 0,
    });
  });

  it('rejects invalid amounts, percents, and people', () => {
    expect(() => computePrice(undefined)).toThrow(/Amount/);
    expect(() => computePrice('')).toThrow(/Amount/);
    expect(() => computePrice('abc')).toThrow(/not a number/);
    expect(() => computePrice(-1)).toThrow(/negative/);
    expect(() => computePrice('$12x')).toThrow(/not a number/);
    expect(() => computePrice(Number.POSITIVE_INFINITY)).toThrow(/finite/);
    expect(() => computePrice(1e13)).toThrow(/too large/);
    expect(() => computePrice(10, { discountPercent: 101 })).toThrow(/between 0 and 100/);
    expect(() => computePrice(10, { taxPercent: -5 })).toThrow(/between 0 and 100/);
    expect(() => computePrice(10, { tipPercent: 'lots' })).toThrow(/not a number/);
    expect(() => computePrice(10, { people: 0 })).toThrow(/whole number/);
    expect(() => computePrice(10, { people: 2.5 })).toThrow(/whole number/);
    expect(() => computePrice(10, { people: 10001 })).toThrow(/whole number/);
  });

  it('clips long bad input in error messages', () => {
    try {
      computePrice(`${'z'.repeat(200)}`);
      throw new Error('Expected computePrice to fail.');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      expect(message.length).toBeLessThan(100);
      expect(message).toMatch(/not a number/);
    }
  });
});

describe('tallyValues', () => {
  it('counts values, sorts by count, and keeps first appearance for ties', () => {
    expect(tallyValues(['milk', 'eggs', 'milk', 'bread', 'milk', 'eggs'])).toEqual([
      { value: 'milk', count: 3, percent: 50 },
      { value: 'eggs', count: 2, percent: 33.3 },
      { value: 'bread', count: 1, percent: 16.7 },
    ]);
  });

  it('trims text, ignores case by default, and can be case-sensitive', () => {
    expect(tallyValues([' Tea ', 'tea', 'TEA', 'coffee'])).toEqual([
      { value: 'Tea', count: 3, percent: 75 },
      { value: 'coffee', count: 1, percent: 25 },
    ]);
    expect(tallyValues(['Tea', 'tea', 'TEA'], { ignoreCase: false }).map((entry) => entry.count)).toEqual([1, 1, 1]);
  });

  it('skips missing and empty values', () => {
    expect(tallyValues([null, undefined, '', '   ', 'yes', 0, false])).toEqual([
      { value: 'yes', count: 1, percent: 33.3 },
      { value: '0', count: 1, percent: 33.3 },
      { value: 'false', count: 1, percent: 33.3 },
    ]);
    expect(tallyValues([null, '', '  '])).toEqual([]);
  });

  it('counts numbers, booleans, and objects as text', () => {
    expect(tallyValues([2, 2, '2', true])).toEqual([
      { value: '2', count: 3, percent: 75 },
      { value: 'true', count: 1, percent: 25 },
    ]);
    expect(tallyValues([{ a: 1 }, { a: 1 }])).toEqual([{ value: '{"a":1}', count: 2, percent: 100 }]);
  });

  it('applies max and treats non-positive max as no limit', () => {
    const values = ['a', 'b', 'b', 'c', 'c', 'c'];
    expect(tallyValues(values, { max: 2 })).toEqual([
      { value: 'c', count: 3, percent: 50 },
      { value: 'b', count: 2, percent: 33.3 },
    ]);
    expect(tallyValues(values, { max: 0 })).toHaveLength(3);
    expect(tallyValues(values, { max: -1 })).toHaveLength(3);
    expect(tallyValues(values, { max: 99 })).toHaveLength(3);
  });

  it('rejects non-list input and oversized lists', () => {
    expect(() => tallyValues('not a list' as unknown as unknown[])).toThrow(/list/);
    expect(() => tallyValues(new Array(100001).fill('x'))).toThrow(/too large/);
  });
});
