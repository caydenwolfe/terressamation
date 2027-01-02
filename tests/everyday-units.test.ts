import { describe, expect, it } from 'vitest';
import { convertUnit, scaleRecipe } from '../shared/everyday-units';

describe('Unit Converter helper', () => {
  it('converts temperature, length, weight, volume, and cooking presets', () => {
    expect(convertUnit('f-to-c', 350)).toMatchObject({ result: 176.67, fromUnit: '°F', toUnit: '°C' });
    expect(convertUnit('c-to-f', 180)).toMatchObject({ result: 356, fromUnit: '°C', toUnit: '°F' });
    expect(convertUnit('km-to-mi', 10).result).toBe(6.21);
    expect(convertUnit('mi-to-km', 5)).toMatchObject({ result: 8.05, toUnit: 'km' });
    expect(convertUnit('m-to-ft', 10).result).toBe(32.81);
    expect(convertUnit('ft-to-m', 10).result).toBe(3.05);
    expect(convertUnit('cm-to-in', 30)).toMatchObject({ result: 11.81, toUnit: 'inches' });
    expect(convertUnit('in-to-cm', 12).result).toBe(30.48);
    expect(convertUnit('kg-to-lb', 70).result).toBe(154.32);
    expect(convertUnit('lb-to-kg', 150)).toMatchObject({ result: 68.04, toUnit: 'kg' });
    expect(convertUnit('oz-to-g', 8).result).toBe(226.8);
    expect(convertUnit('g-to-oz', 100).result).toBe(3.53);
    expect(convertUnit('l-to-gal', 10)).toMatchObject({ result: 2.64, toUnit: 'US gallons' });
    expect(convertUnit('gal-to-l', 2).result).toBe(7.57);
    expect(convertUnit('cups-to-ml', 2)).toMatchObject({ result: 473.18, toUnit: 'ml' });
    expect(convertUnit('ml-to-cups', 500)).toMatchObject({ result: 2.11, toUnit: 'US cups' });
    expect(convertUnit('tbsp-to-ml', 2).result).toBe(29.57);
    expect(convertUnit('tsp-to-ml', 3).result).toBe(14.79);
    expect(convertUnit('ml-to-tbsp', 30)).toMatchObject({ result: 2.03, toUnit: 'tablespoons' });
    expect(convertUnit('ml-to-tsp', 15)).toMatchObject({ result: 3.04, toUnit: 'teaspoons' });
  });

  it('parses numeric text and clamps decimals', () => {
    expect(convertUnit('km-to-mi', ' 10 ').result).toBe(6.21);
    expect(convertUnit('km-to-mi', '1,000').result).toBe(621.37);
    expect(convertUnit('km-to-mi', '$10').result).toBe(6.21);
    expect(convertUnit('f-to-c', 350, 0).result).toBe(177);
    expect(convertUnit('f-to-c', 350, 6).result).toBe(176.666667);
    expect(convertUnit('f-to-c', 350, 99).result).toBe(176.666667);
    expect(convertUnit('c-to-f', 0, -3).result).toBe(32);
  });

  it('rejects unknown presets and bad values', () => {
    expect(() => convertUnit('f-to-k', 100)).toThrow(/does not know the conversion/i);
    expect(() => convertUnit('toString', 100)).toThrow(/does not know the conversion/i);
    expect(() => convertUnit('__proto__', 100)).toThrow(/does not know the conversion/i);
    expect(() => convertUnit('f-to-c', '')).toThrow(/needs a number/i);
    expect(() => convertUnit('f-to-c', 'warm')).toThrow(/could not read/i);
    expect(() => convertUnit('f-to-c', Number.NaN)).toThrow(/finite number/i);
    expect(() => convertUnit('f-to-c', Number.POSITIVE_INFINITY)).toThrow(/finite number/i);
  });
});

describe('Recipe Scaler helper', () => {
  it('scales integer, decimal, fraction, and mixed quantities', () => {
    const input = '1 1/2 cups flour\n2 eggs\n0.5 tsp salt';
    expect(scaleRecipe(input, 2, 3)).toBe('2 1/4 cups flour\n3 eggs\n3/4 tsp salt');
    expect(scaleRecipe('3 cups water\n1/2 tsp salt\n2 egg', 4, 2)).toBe(
      '1 1/2 cups water\n1/4 tsp salt\n1 egg',
    );
    expect(scaleRecipe('2 eggs', 2, 4)).toBe('4 eggs');
    expect(scaleRecipe('1-1/2 cups milk', 1, 2)).toBe('3 cups milk');
  });

  it('handles unicode fractions and lines without a quantity', () => {
    expect(scaleRecipe('½ cup milk\n1½ tbsp sugar\n2 ½ cups water', 2, 4)).toBe(
      '1 cup milk\n3 tbsp sugar\n5 cups water',
    );
    expect(scaleRecipe('salt to taste\n2 eggs\n1x2 pan', 2, 4)).toBe('salt to taste\n4 eggs\n1x2 pan');
    expect(scaleRecipe('2 cups flour\r\n\r\n2 eggs  \r\n', 2, 4)).toBe('4 cups flour\n\n4 eggs');
  });

  it('keeps approximation friendly and avoids floating point noise', () => {
    expect(scaleRecipe('2 cups rice', 1, 3)).toBe('6 cups rice');
    expect(scaleRecipe('1/3 cup oil', 1, 2)).toBe('2/3 cup oil');
    expect(scaleRecipe('2 tbsp sugar', 2, 1)).toBe('1 tbsp sugar');
    expect(scaleRecipe('1 tsp salt', 1, 1.5)).toBe('1 1/2 tsp salt');
  });

  it('rejects bad servings and oversized recipes', () => {
    expect(() => scaleRecipe('1 egg', 0, 2)).toThrow(/greater than 0/i);
    expect(() => scaleRecipe('1 egg', 2, -1)).toThrow(/greater than 0/i);
    expect(() => scaleRecipe('1 egg', '', 2)).toThrow(/required/i);
    expect(() => scaleRecipe('1 egg', 'two', 4)).toThrow(/greater than 0/i);
    expect(() => scaleRecipe('1 egg', 1, 200000)).toThrow(/greater than 0/i);
    expect(() => scaleRecipe(`${'1' + '0'.repeat(300)} cups`, 0.000001, 100000)).toThrow(/could not scale/i);
    expect(() => scaleRecipe('a'.repeat(100001), 1, 2)).toThrow(/too long/i);
    const tooMany = Array.from({ length: 501 }, () => '1 egg').join('\n');
    expect(() => scaleRecipe(tooMany, 1, 2)).toThrow(/too many lines/i);
  });
});
