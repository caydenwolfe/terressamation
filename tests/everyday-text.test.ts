import { describe, expect, it } from 'vitest';
import { cleanText, extractDetails, textStats } from '../shared/everyday-text';

describe('cleanText', () => {
  it('tidies spaces, line breaks, smart quotes, and ellipsis', () => {
    const input = '  Hello   WORLD \u2014 it\u2019s   me\u2026  \r\n\r\n\r\n\r\nNext\u00a0line  ';
    expect(cleanText('tidy', input)).toBe("Hello WORLD \u2014 it's me...\n\nNext line");
  });

  it('title-cases with small words, hyphens, apostrophes, and acronyms', () => {
    expect(cleanText('titleCase', 'the quick brown fox jumps over the lazy dog')).toBe(
      'The Quick Brown Fox Jumps Over the Lazy Dog',
    );
    expect(cleanText('titleCase', 'a tale of two cities')).toBe('A Tale of Two Cities');
    expect(cleanText('titleCase', 'state-of-the-art design')).toBe('State-of-the-Art Design');
    expect(cleanText('titleCase', "don't stop believing")).toBe("Don't Stop Believing");
    expect(cleanText('titleCase', 'PDF guide for USA')).toBe('PDF Guide for USA');
  });

  it('sentence-cases and keeps acronyms', () => {
    expect(cleanText('sentenceCase', 'hello   world. this is USA! next one?')).toBe(
      'Hello world. This is USA! Next one?',
    );
    expect(cleanText('sentenceCase', '')).toBe('');
  });

  it('builds URL slugs with accents removed', () => {
    expect(cleanText('slug', 'Crème Brûlée & Café — 2027!')).toBe('creme-brulee-cafe-2027');
    expect(cleanText('slug', '  --Already__Slug--  ')).toBe('already-slug');
  });

  it('converts objects and rejects unknown operations and oversized text', () => {
    expect(cleanText('tidy', { hello: 'world' })).toBe('{"hello":"world"}');
    expect(cleanText('tidy', null)).toBe('');
    expect(() => cleanText('shout', 'hello')).toThrow(/Unknown Tidy Text operation "shout"/);
    expect(() => cleanText('tidy', 'a'.repeat(1024 * 1024 + 1))).toThrow('Text input is too large.');
  });
});

describe('extractDetails', () => {
  it('finds unique emails in order', () => {
    const text = 'Write to Ada@Example.com or ada@example.com; repeat Ada@Example.com';
    expect(extractDetails('emails', text)).toEqual(['Ada@Example.com', 'ada@example.com']);
  });

  it('finds phone numbers and ignores long card numbers', () => {
    const text = 'Call 555-123-4567 or (555) 010-2030 or +1 555 010 2030. Card 4111 1111 1111 1111.';
    expect(extractDetails('phones', text)).toEqual([
      '555-123-4567',
      '(555) 010-2030',
      '+1 555 010 2030',
    ]);
  });

  it('finds links and trims trailing punctuation and closing brackets', () => {
    const text = 'Visit https://example.com/a?b=1). Also www.example.org/x, and (http://test.dev/p).';
    expect(extractDetails('links', text)).toEqual([
      'https://example.com/a?b=1',
      'www.example.org/x',
      'http://test.dev/p',
    ]);
  });

  it('finds money amounts, dates, and returns nothing for empty text', () => {
    expect(extractDetails('amounts', 'Total $1,234.50 plus 20 EUR and £ 4.99, not 12345')).toEqual([
      '$1,234.50',
      '20 EUR',
      '£ 4.99',
    ]);
    expect(extractDetails('dates', 'Due 2027-03-14 or 3/14/2027, not 2027-13')).toEqual([
      '2027-03-14',
      '3/14/2027',
    ]);
    expect(extractDetails('emails', '   ')).toEqual([]);
  });

  it('caps results at 50 and rejects unknown kinds and oversized text', () => {
    const many = Array.from({ length: 60 }, (_, index) => `user${index}@example.com`).join(' ');
    const emails = extractDetails('emails', many);
    expect(emails).toHaveLength(50);
    expect(emails[0]).toBe('user0@example.com');
    expect(() => extractDetails('codes', 'hello')).toThrow(/Unknown Find Details type "codes"/);
    expect(() => extractDetails('emails', 'a'.repeat(1024 * 1024 + 1))).toThrow('Text input is too large.');
  });
});

describe('textStats', () => {
  it('counts characters, words, sentences, paragraphs, and reading time', () => {
    const text = 'Hello world. This is a test!\n\nSecond paragraph here?';
    const stats = textStats(text);
    expect(stats.characters).toBe(text.length);
    expect(stats.charactersNoSpaces).toBe(text.replace(/\s/g, '').length);
    expect(stats.words).toBe(9);
    expect(stats.sentences).toBe(3);
    expect(stats.paragraphs).toBe(2);
    expect(stats.readingMinutes).toBe(1);
  });

  it('returns zeros for empty text and rounds reading time up', () => {
    expect(textStats('')).toEqual({
      characters: 0,
      charactersNoSpaces: 0,
      words: 0,
      sentences: 0,
      paragraphs: 0,
      readingMinutes: 0,
    });
    const long = Array.from({ length: 201 }, () => 'word').join(' ');
    expect(textStats(long).readingMinutes).toBe(2);
    expect(() => textStats('a'.repeat(1024 * 1024 + 1))).toThrow('Text input is too large.');
  });
});
