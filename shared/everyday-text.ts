/** Everyday text helpers: tidy copied text, find details, and count text. */

export const EVERYDAY_TEXT_LIMIT = 1024 * 1024;

const SMALL_WORDS = new Set([
  'a',
  'an',
  'the',
  'and',
  'but',
  'or',
  'nor',
  'for',
  'so',
  'yet',
  'at',
  'by',
  'in',
  'of',
  'on',
  'to',
  'up',
  'as',
]);

function asText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function checkedText(value: unknown): string {
  const text = asText(value);
  if (text.length > EVERYDAY_TEXT_LIMIT) throw new Error('Text input is too large.');
  return text;
}

function normalizeBasics(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u2018\u2019\u201a\u201b]/g, "'")
    .replace(/[\u201c\u201d\u201e\u201f]/g, '"')
    .replace(/\u2026/g, '...');
}

function tidyText(text: string): string {
  return normalizeBasics(text)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isAllCapsToken(word: string): boolean {
  return /^[\p{Lu}\p{N}]{2,}$/u.test(word);
}

function titleCaseWord(word: string, keepCapitalized: boolean): string {
  if (isAllCapsToken(word)) return word;
  if (!keepCapitalized && SMALL_WORDS.has(word.toLowerCase())) return word.toLowerCase();
  const lower = word.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function titleCaseText(text: string): string {
  return normalizeBasics(text)
    .split('\n')
    .map((line) => {
      const clean = line.replace(/[ \t]+/g, ' ').trim();
      if (!clean) return '';
      const matches = [...clean.matchAll(/[\p{L}\p{N}]+(?:['\u2019][\p{L}\p{N}]+)*/gu)];
      if (matches.length === 0) return clean;
      let out = '';
      let lastIndex = 0;
      matches.forEach((match, index) => {
        const start = match.index ?? 0;
        out += clean.slice(lastIndex, start);
        out += titleCaseWord(match[0], index === 0 || index === matches.length - 1);
        lastIndex = start + match[0].length;
      });
      out += clean.slice(lastIndex);
      return out;
    })
    .join('\n');
}

function sentenceCaseText(text: string): string {
  const clean = normalizeBasics(text).replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const matches = [...clean.matchAll(/[\p{L}\p{N}]+(?:['\u2019][\p{L}\p{N}]+)*/gu)];
  let out = '';
  let lastIndex = 0;
  let sentenceStart = true;
  matches.forEach((match) => {
    const start = match.index ?? 0;
    const gap = clean.slice(lastIndex, start);
    out += gap;
    if (/[.!?]/.test(gap)) sentenceStart = true;
    const word = match[0];
    const keepWord = isAllCapsToken(word) || (/^[\p{Lu}]$/u.test(word) && word === word.toUpperCase() && word.toLowerCase() === 'i');
    let next = keepWord ? word : word.toLowerCase();
    if (sentenceStart && next.length > 0) {
      next = next.charAt(0).toUpperCase() + next.slice(1);
    }
    out += next;
    lastIndex = start + word.length;
    sentenceStart = false;
  });
  out += clean.slice(lastIndex);
  return out;
}

function slugText(text: string): string {
  return normalizeBasics(text)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function cleanText(operation: string, value: unknown): string {
  const text = checkedText(value);
  switch (operation) {
    case 'tidy':
      return tidyText(text);
    case 'titleCase':
      return titleCaseText(text);
    case 'sentenceCase':
      return sentenceCaseText(text);
    case 'slug':
      return slugText(text);
    default:
      throw new Error(`Unknown Tidy Text operation "${operation}".`);
  }
}

function uniqueMatches(candidates: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of candidates) {
    const text = candidate.trim().slice(0, 200);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    out.push(text);
    if (out.length >= 50) break;
  }
  return out;
}

function extractEmails(text: string): string[] {
  return uniqueMatches(text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}/g) ?? []);
}

function trimLinkPunctuation(value: string): string {
  let link = value.replace(/[.,;:!?]+$/g, '');
  const pairs: [string, string][] = [
    ['(', ')'],
    ['[', ']'],
    ['{', '}'],
  ];
  for (const [open, close] of pairs) {
    let opens = 0;
    let closes = 0;
    for (let index = 0; index < link.length; index += 1) {
      if (link[index] === open) opens += 1;
      else if (link[index] === close) closes += 1;
    }
    while (closes > opens && link.endsWith(close)) {
      link = link.slice(0, -1).replace(/[.,;:!?]+$/g, '');
      closes -= 1;
    }
  }
  return link;
}

function extractLinks(text: string): string[] {
  const pattern = /(?:https?:\/\/|www\.)[^\s<>"'\u0060]+/gi;
  const found: string[] = [];
  for (const match of text.matchAll(pattern)) {
    const link = trimLinkPunctuation(match[0]);
    if (link) found.push(link);
  }
  return uniqueMatches(found);
}

function extractPhones(text: string): string[] {
  const pattern =
    /(?:\+\d{8,15}\b)|(?:(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]\d{3,4})/g;
  const found: string[] = [];
  for (const match of text.matchAll(pattern)) {
    const raw = match[0];
    const index = match.index ?? 0;
    const prefix = text.slice(Math.max(0, index - 1), index);
    if (/[\d+]/.test(prefix)) continue;
    const rest = text.slice(index + raw.length);
    if (/^[\s.-]?\d/.test(rest)) continue;
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) continue;
    found.push(raw.trim());
  }
  return uniqueMatches(found);
}

function extractAmounts(text: string): string[] {
  const pattern =
    /(?:[$€£¥₹]\s?\d[\d,]*(?:\.\d{1,2})?|\b\d[\d,]*(?:\.\d{1,2})?\s?(?:USD|EUR|GBP|CAD|AUD|JPY|INR)\b)/gi;
  return uniqueMatches(text.match(pattern) ?? []);
}

function extractDates(text: string): string[] {
  const pattern = /\b\d{4}-\d{1,2}-\d{1,2}\b|\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g;
  return uniqueMatches(text.match(pattern) ?? []);
}

export function extractDetails(kind: string, value: unknown): string[] {
  const text = checkedText(value);
  if (!text.trim()) return [];
  switch (kind) {
    case 'emails':
      return extractEmails(text);
    case 'phones':
      return extractPhones(text);
    case 'links':
      return extractLinks(text);
    case 'amounts':
      return extractAmounts(text);
    case 'dates':
      return extractDates(text);
    default:
      throw new Error(`Unknown Find Details type "${kind}".`);
  }
}

export function textStats(value: unknown): {
  characters: number;
  charactersNoSpaces: number;
  words: number;
  sentences: number;
  paragraphs: number;
  readingMinutes: number;
} {
  const text = checkedText(value);
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const normalized = text.replace(/\r\n?/g, '\n');
  const sentences = normalized
    .split(/[.!?]+/)
    .filter((segment) => segment.trim().length > 0).length;
  const paragraphs = normalized.split(/\n[ \t]*\n/).filter((block) => block.trim().length > 0).length;
  return {
    characters: text.length,
    charactersNoSpaces: text.replace(/\s/g, '').length,
    words,
    sentences,
    paragraphs,
    readingMinutes: Math.ceil(words / 200),
  };
}
