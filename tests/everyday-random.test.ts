import { describe, expect, it } from 'vitest';
import { pickItems } from '../shared/everyday-random';

describe('everyday random pick helper', () => {
  it('returns the same picks for the same seed', () => {
    const choices = ['pasta', 'tacos', 'soup', 'salad', 'curry'];
    const first = pickItems(choices, { count: 3, seed: 'dinner' });
    const second = pickItems(choices, { count: 3, seed: '  dinner  ' });
    expect(first).toEqual(second);
    expect(first).toEqual(['curry', 'salad', 'tacos']);
  });

  it('changes picks when the seed changes', () => {
    const choices = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
    const left = pickItems(choices, { count: 4, seed: 'monday' });
    const right = pickItems(choices, { count: 4, seed: 'tuesday' });
    expect(left).not.toEqual(right);
  });

  it('picks unique items and clamps count to the list length', () => {
    const choices = ['a', 'b', 'c', 'd', 'e'];
    const picked = pickItems(choices, { count: 4 });
    expect(picked).toHaveLength(4);
    expect(new Set(picked).size).toBe(4);
    for (const item of picked) expect(choices).toContain(item);

    const clamped = pickItems(choices, { count: 50, seed: 'many' });
    expect(clamped).toHaveLength(5);
    expect(new Set(clamped).size).toBe(5);
    expect(clamped.slice().sort()).toEqual(choices.slice().sort());
  });

  it('picks with replacement when unique is false', () => {
    const picked = pickItems(['a', 'b', 'c'], { count: 6, unique: false, seed: 'repeats' });
    expect(picked).toHaveLength(6);
    for (const item of picked) expect(['a', 'b', 'c']).toContain(item);
    expect(picked).toEqual(['b', 'a', 'b', 'b', 'c', 'a']);
  });

  it('does not mutate the input list and accepts numeric text options', () => {
    const choices = ['a', 'b', 'c'];
    const picked = pickItems(choices, { count: '2', unique: 'true', seed: 'keep' });
    expect(picked).toHaveLength(2);
    expect(choices).toEqual(['a', 'b', 'c']);
  });

  it('returns an empty list for no items', () => {
    expect(pickItems([])).toEqual([]);
    expect(pickItems([], { count: 3, seed: 'x' })).toEqual([]);
  });

  it('rejects invalid counts', () => {
    for (const count of [0, -1, 1.5, 51, 'abc', Number.NaN]) {
      expect(() => pickItems(['a'], { count })).toThrow('Count must be a whole number between 1 and 50.');
    }
  });

  it('limits very long seeds without failing', () => {
    const choices = ['a', 'b', 'c', 'd'];
    const long = 'x'.repeat(500);
    expect(pickItems(choices, { seed: long })).toEqual(pickItems(choices, { seed: 'x'.repeat(200) }));
  });
});
