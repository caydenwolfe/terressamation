/**
 * Random pick helpers for the Random Picker node.
 *
 * Uses Web Crypto when no seed is provided so the same code runs in Node 20 and
 * browsers. A non-empty seed switches to a small deterministic PRNG so tests
 * and repeat runs are predictable.
 */

const MAX_COUNT = 50;
const MAX_SEED_LENGTH = 200;

function parseCount(value: unknown): number {
  if (value === undefined || value === null || value === '') return 1;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n < 1 || n > MAX_COUNT) {
    throw new Error('Count must be a whole number between 1 and 50.');
  }
  return n;
}

function parseUnique(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'boolean') return value;
  if (value === 0 || value === '0' || value === 'false') return false;
  if (value === 1 || value === '1' || value === 'true') return true;
  return Boolean(value);
}

/** cyrb128 string hash producing four 32-bit seeds. */
function hashSeed(seed: string): [number, number, number, number] {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < seed.length; i += 1) {
    const k = seed.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

/** sfc32 PRNG seeded from a string; returns floats in [0, 1). */
function seededRandom(seed: string): () => number {
  const [a, b, c, d] = hashSeed(seed);
  let x = a;
  let y = b;
  let z = c;
  let w = d;
  return () => {
    let t = (x + y) | 0;
    x = y ^ (y >>> 9);
    y = (z + (z << 3)) | 0;
    z = (z << 21) | (z >>> 11);
    w = (w + 1) | 0;
    t = (t + w) | 0;
    z = (z + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

function randomUint32(): number {
  const webCrypto = globalThis.crypto;
  if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') {
    throw new Error('No secure random source is available.');
  }
  const buffer = new Uint32Array(1);
  webCrypto.getRandomValues(buffer);
  return buffer[0];
}

/** Uniform integer in [0, maxExclusive) with rejection sampling for crypto. */
function randomIndex(maxExclusive: number, seeded: (() => number) | null): number {
  if (maxExclusive <= 1) return 0;
  if (seeded) return Math.floor(seeded() * maxExclusive);
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  let value = randomUint32();
  while (value >= limit) value = randomUint32();
  return value % maxExclusive;
}

export function pickItems<T>(
  items: readonly T[],
  options: { count?: unknown; unique?: unknown; seed?: unknown } = {},
): T[] {
  const count = parseCount(options.count);
  const unique = parseUnique(options.unique);
  const rawSeed = options.seed === undefined || options.seed === null ? '' : String(options.seed).trim();
  const seed = rawSeed.slice(0, MAX_SEED_LENGTH);
  const seeded = seed ? seededRandom(seed) : null;

  if (!Array.isArray(items) || items.length === 0) return [];
  if (!unique) {
    const picked: T[] = [];
    for (let i = 0; i < count; i += 1) {
      picked.push(items[randomIndex(items.length, seeded)]);
    }
    return picked;
  }

  const pool = [...items];
  const picks = Math.min(count, pool.length);
  for (let i = 0; i < picks; i += 1) {
    const j = i + randomIndex(pool.length - i, seeded);
    const swap = pool[i];
    pool[i] = pool[j];
    pool[j] = swap;
  }
  return pool.slice(0, picks);
}
