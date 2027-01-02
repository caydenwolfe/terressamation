import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../server/app';
import { Store } from '../server/store';
import { BrowserBackend } from '../src/lib/browser/backend';
import { BrowserStore, memoryStorage } from '../src/lib/browser/store';
import type { ApiKeyCreated, ApiKeyMeta } from '../shared/types';

const STUDIO_KEY = 'studio-test-key-api-scopes-123';
const AUTH = { Authorization: `Bearer ${STUDIO_KEY}` };
const ALL_SCOPES = ['read', 'run', 'write'];
const DAY_MS = 86_400_000;

let dir: string;
let store: Store;
let app: Express;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terressamation-key-scopes-'));
  store = new Store(dir);
  app = createApp(store, { accessKey: STUDIO_KEY });
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function createServerKey(body: Record<string, unknown> = { name: 'Test key' }): Promise<{
  key: string;
  meta: ApiKeyMeta;
}> {
  const res = await request(app).post('/api/api-keys').set(AUTH).send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { key: res.body.key as string, meta: res.body.meta as ApiKeyMeta };
}

async function createServerWorkflow(name = 'Scope flow'): Promise<string> {
  const res = await request(app)
    .post('/api/workflows')
    .set(AUTH)
    .send({ name, workflow: { nodes: [{ id: 'm', type: 'trigger.manual', name: 'Manual', position: { x: 0, y: 0 }, config: {} }], edges: [] } });
  expect(res.status).toBe(201);
  return res.body.workflow.id as string;
}

function makeBackend() {
  const storage = memoryStorage();
  return { storage, backend: new BrowserBackend(storage) };
}

async function createBrowserKey(
  backend: BrowserBackend,
  body: Record<string, unknown> = { name: 'Browser key' },
): Promise<{ key: string; meta: ApiKeyMeta }> {
  const created = (await backend.request('POST', '/api/api-keys', body)) as ApiKeyCreated;
  return { key: created.key, meta: created.meta };
}

async function browserError(promise: Promise<unknown>): Promise<{ status?: number; message?: string }> {
  try {
    await promise;
  } catch (error) {
    return error as { status?: number; message?: string };
  }
  throw new Error('Expected the request to fail.');
}

describe('server API key scopes and expiry', () => {
  it('creates keys with default or selected scopes and optional expiry, and lists metadata safely', async () => {
    const full = await createServerKey({ name: 'Full key' });
    expect(full.meta.scopes).toEqual(ALL_SCOPES);
    expect(full.meta.expiresAt).toBeNull();

    const limited = await createServerKey({ name: 'Read only', scopes: ['read'], expiresInDays: 7 });
    expect(limited.meta.scopes).toEqual(['read']);
    expect(limited.meta.expiresAt).toBeTruthy();
    const days = (Date.parse(limited.meta.expiresAt as string) - Date.now()) / DAY_MS;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7.01);

    const deduped = await createServerKey({ name: 'Deduped', scopes: ['write', 'read', 'write'] });
    expect(deduped.meta.scopes).toEqual(['read', 'write']);

    const never = await createServerKey({ name: 'Never', scopes: ['run'], expiresInDays: null });
    expect(never.meta.scopes).toEqual(['run']);
    expect(never.meta.expiresAt).toBeNull();

    const list = await request(app).get('/api/api-keys').set(AUTH);
    expect(list.status).toBe(200);
    const keys = list.body.keys as ApiKeyMeta[];
    expect(keys.find((key) => key.id === limited.meta.id)).toMatchObject({
      scopes: ['read'],
      expiresAt: limited.meta.expiresAt,
    });
    const text = JSON.stringify(list.body);
    for (const item of [full, limited, deduped, never]) {
      expect(text).not.toContain(item.key);
    }
    expect(Object.keys(keys[0])).not.toEqual(expect.arrayContaining(['hash', 'secret']));
  });

  it('rejects invalid scopes, empty scopes, and invalid expiry values with 400', async () => {
    const cases: Record<string, unknown>[] = [
      { name: 'x'.repeat(61) },
      { name: '   ' },
      { name: 'Bad scope', scopes: ['admin'] },
      { name: 'Bad scope type', scopes: 'read' },
      { name: 'Empty scopes', scopes: [] },
      { name: 'String expiry', expiresInDays: '7' },
      { name: 'Zero expiry', expiresInDays: 0 },
      { name: 'Negative expiry', expiresInDays: -1 },
      { name: 'Fractional expiry', expiresInDays: 1.5 },
      { name: 'Too long expiry', expiresInDays: 3651 },
    ];
    for (const body of cases) {
      const res = await request(app).post('/api/api-keys').set(AUTH).send(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(typeof res.body.error).toBe('string');
    }
    // NaN and Infinity cannot travel through JSON, so check the store directly.
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => store.createApiKey({ name: 'Bad number', expiresInDays: bad })).toThrow(/Expiry/);
    }
    expect((await request(app).get('/api/api-keys').set(AUTH)).body.keys).toHaveLength(0);
  });

  it('enforces read, run, and write scopes on server /api/v1 routes', async () => {
    const workflowId = await createServerWorkflow();
    const readKey = await createServerKey({ name: 'Reader', scopes: ['read'] });
    const runKey = await createServerKey({ name: 'Runner', scopes: ['run'] });
    const writeKey = await createServerKey({ name: 'Writer', scopes: ['write'] });

    const auth = (key: string) => ({ Authorization: `Bearer ${key}` });

    // read key
    for (const url of ['/api/v1', '/api/v1/workflows', `/api/v1/workflows/${workflowId}`, '/api/v1/executions', '/api/v1/templates', '/api/v1/nodes']) {
      const res = await request(app).get(url).set(auth(readKey.key));
      expect(res.status, url).toBe(200);
    }
    const readPost = await request(app).post('/api/v1/workflows').set(auth(readKey.key)).send({ name: 'No' });
    expect(readPost.status).toBe(403);
    expect(readPost.body.error).toBe('This API key does not have the "write" scope.');
    const readRun = await request(app).post(`/api/v1/workflows/${workflowId}/run`).set(auth(readKey.key)).send({});
    expect(readRun.status).toBe(403);
    expect(readRun.body.error).toBe('This API key does not have the "run" scope.');
    const readRetry = await request(app).post('/api/v1/executions/exec_missing/retry').set(auth(readKey.key));
    expect(readRetry.status).toBe(403);
    expect(readRetry.body.error).toBe('This API key does not have the "run" scope.');

    // run key
    const runRun = await request(app)
      .post(`/api/v1/workflows/${workflowId}/run`)
      .set(auth(runKey.key))
      .send({ triggerData: { note: 'hi' } });
    expect(runRun.status).toBe(200);
    const executionId = runRun.body.execution.id as string;
    const runRetry = await request(app).post(`/api/v1/executions/${executionId}/retry`).set(auth(runKey.key));
    expect(runRetry.status).toBe(200);
    const runRead = await request(app).get('/api/v1/workflows').set(auth(runKey.key));
    expect(runRead.status).toBe(403);
    expect(runRead.body.error).toBe('This API key does not have the "read" scope.');
    const runWrite = await request(app).post('/api/v1/workflows').set(auth(runKey.key)).send({ name: 'No' });
    expect(runWrite.status).toBe(403);
    expect(runWrite.body.error).toBe('This API key does not have the "write" scope.');
    const runActivate = await request(app).post(`/api/v1/workflows/${workflowId}/activate`).set(auth(runKey.key));
    expect(runActivate.status).toBe(403);
    expect(runActivate.body.error).toBe('This API key does not have the "write" scope.');

    // write key
    const writeRead = await request(app).get('/api/v1/workflows').set(auth(writeKey.key));
    expect(writeRead.status).toBe(403);
    expect(writeRead.body.error).toBe('This API key does not have the "read" scope.');
    const writeCreate = await request(app).post('/api/v1/workflows').set(auth(writeKey.key)).send({ name: 'New flow' });
    expect(writeCreate.status).toBe(201);
    const newId = writeCreate.body.workflow.id as string;
    expect((await request(app).put(`/api/v1/workflows/${newId}`).set(auth(writeKey.key)).send({ tags: ['x'] })).status).toBe(200);
    expect((await request(app).post(`/api/v1/workflows/${newId}/activate`).set(auth(writeKey.key))).status).toBe(200);
    expect((await request(app).post(`/api/v1/workflows/${newId}/deactivate`).set(auth(writeKey.key))).status).toBe(200);
    expect((await request(app).delete(`/api/v1/workflows/${newId}`).set(auth(writeKey.key))).status).toBe(200);
    const writeRun = await request(app).post(`/api/v1/workflows/${workflowId}/run`).set(auth(writeKey.key)).send({});
    expect(writeRun.status).toBe(403);
    expect(writeRun.body.error).toBe('This API key does not have the "run" scope.');

    // default key keeps full access
    const full = await createServerKey({ name: 'Full' });
    expect((await request(app).get('/api/v1/workflows').set(auth(full.key))).status).toBe(200);
    expect((await request(app).post(`/api/v1/workflows/${workflowId}/run`).set(auth(full.key)).send({})).status).toBe(200);
    expect((await request(app).post('/api/v1/workflows').set(auth(full.key)).send({ name: 'Full flow' })).status).toBe(201);
  });

  it('rejects expired keys with 401 while keeping invalid-key and missing-key messages', async () => {
    const { key, meta } = await createServerKey({ name: 'Short lived', scopes: ['read'], expiresInDays: 1 });
    const before = await request(app).get('/api/v1/workflows').set('X-API-Key', key);
    expect(before.status).toBe(200);

    const realNow = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(realNow + 2 * DAY_MS);
    const expired = await request(app).get('/api/v1/workflows').set('Authorization', `Bearer ${key}`);
    expect(expired.status).toBe(401);
    expect(expired.body).toEqual({ error: 'This API key has expired.' });

    const invalid = await request(app).get('/api/v1/workflows').set('Authorization', 'Bearer trm_wrong');
    expect(invalid.status).toBe(401);
    expect(invalid.body.error).toBe('Missing or invalid API key. Create a key under Developers.');
    expect((await request(app).get('/api/v1/workflows')).status).toBe(401);
    expect(store.verifyApiKey(key)).toBeUndefined();

    vi.restoreAllMocks();
    const listed = (await request(app).get('/api/api-keys').set(AUTH)).body.keys as ApiKeyMeta[];
    expect(listed.find((item) => item.id === meta.id)?.expiresAt).toBe(meta.expiresAt);
  });

  it('loads legacy stored keys without scopes or expiry as full-access keys', async () => {
    const raw = 'trm_legacy-parity-key-abcdef123456';
    const hash = createHash('sha256').update(raw).digest('hex');
    fs.writeFileSync(
      path.join(dir, 'api-keys.json'),
      JSON.stringify({
        keys: [
          {
            meta: {
              id: 'key_legacy',
              name: 'Legacy key',
              prefix: raw.slice(0, 12),
              createdAt: '2026-01-01T00:00:00.000Z',
            },
            hash,
          },
        ],
      }),
    );
    const legacyStore = new Store(dir);
    const keys = legacyStore.listApiKeys();
    expect(keys).toHaveLength(1);
    expect(keys[0].scopes).toEqual(ALL_SCOPES);
    expect(keys[0].expiresAt).toBeNull();
    const legacyApp = createApp(legacyStore, { accessKey: STUDIO_KEY });
    expect((await request(legacyApp).get('/api/v1/workflows').set('Authorization', `Bearer ${raw}`)).status).toBe(200);
    expect((await request(legacyApp).post('/api/v1/workflows').set('Authorization', `Bearer ${raw}`).send({ name: 'Legacy write' })).status).toBe(201);
  });

  it('checks the API key before parsing the JSON body', async () => {
    const missing = await request(app)
      .post('/api/v1/workflows')
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(missing.status).toBe(401);
    expect(missing.body.error).toBe('Missing or invalid API key. Create a key under Developers.');

    const invalid = await request(app)
      .post('/api/v1/workflows')
      .set('Authorization', 'Bearer trm_wrong')
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(invalid.status).toBe(401);

    const { key } = await createServerKey({ name: 'Parser check' });
    const malformed = await request(app)
      .post('/api/v1/workflows')
      .set('X-API-Key', key)
      .set('Content-Type', 'application/json')
      .send('{"name": ');
    expect(malformed.status).toBe(400);
    expect(malformed.body).toEqual({ error: 'Invalid JSON body.' });

    const huge = await request(app)
      .post('/api/v1/workflows')
      .set('X-API-Key', key)
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ name: 'x', description: 'a'.repeat(2 * 1024 * 1024 + 1000) }));
    expect(huge.status).toBe(413);
    expect(huge.body.error).toBe('Request body is too large (2 MB max).');
  });
});

describe('browser API key scopes and expiry', () => {
  it('creates keys with scopes and expiry, stores only hashes, and enforces scopes locally', async () => {
    const { storage, backend } = makeBackend();
    await backend.request('GET', '/api/workflows');

    const full = await createBrowserKey(backend, { name: 'Full' });
    expect(full.meta.scopes).toEqual(ALL_SCOPES);
    expect(full.meta.expiresAt).toBeNull();
    const rawStorage = storage.getItem('terressamation.browser.v1') ?? '';
    expect(rawStorage).not.toContain(full.key);
    expect(rawStorage).toContain('"scopes"');

    const readKey = await createBrowserKey(backend, { name: 'Reader', scopes: ['read'], expiresInDays: 7 });
    const runKey = await createBrowserKey(backend, { name: 'Runner', scopes: ['run'] });
    const writeKey = await createBrowserKey(backend, { name: 'Writer', scopes: ['write'] });
    expect(readKey.meta.scopes).toEqual(['read']);
    expect(readKey.meta.expiresAt).toBeTruthy();

    for (const invalid of [
      { name: 'Bad', scopes: ['admin'] },
      { name: 'Empty', scopes: [] },
      { name: 'No array', scopes: 'read' },
      { name: 'Bad expiry', expiresInDays: 0 },
      { name: 'Bad expiry 2', expiresInDays: 4000 },
      { name: 'Bad expiry 3', expiresInDays: '7' },
    ]) {
      const err = await browserError(backend.request('POST', '/api/api-keys', invalid));
      expect(err.status, JSON.stringify(invalid)).toBe(400);
    }

    const list = (await backend.request('GET', '/api/api-keys')) as { keys: ApiKeyMeta[] };
    expect(list.keys.find((key) => key.id === readKey.meta.id)).toMatchObject({
      scopes: ['read'],
      expiresAt: readKey.meta.expiresAt,
    });
    expect(JSON.stringify(list)).not.toContain(full.key);

    const auth = (key: string) => ({ headers: { Authorization: `Bearer ${key}` } });
    const created = (await backend.request(
      'POST',
      '/api/workflows',
      { name: 'Scope browser flow' },
      auth(writeKey.key),
    )) as { workflow: { id: string } };
    const workflowId = created.workflow.id;

    for (const url of ['/api/v1', '/api/v1/workflows', `/api/v1/workflows/${workflowId}`, '/api/v1/executions', '/api/v1/templates', '/api/v1/nodes']) {
      await expect(backend.request('GET', url, undefined, auth(readKey.key))).resolves.toBeTruthy();
    }
    const readWrite = await browserError(backend.request('POST', '/api/v1/workflows', { name: 'No' }, auth(readKey.key)));
    expect(readWrite.status).toBe(403);
    expect(readWrite.message).toBe('This API key does not have the "write" scope.');
    const readRun = await browserError(backend.request('POST', `/api/v1/workflows/${workflowId}/run`, {}, auth(readKey.key)));
    expect(readRun.status).toBe(403);
    expect(readRun.message).toBe('This API key does not have the "run" scope.');

    const run = (await backend.request(
      'POST',
      `/api/v1/workflows/${workflowId}/run`,
      { triggerData: { note: 'hi' } },
      auth(runKey.key),
    )) as { execution: { id: string } };
    await expect(
      backend.request('POST', `/api/v1/executions/${run.execution.id}/retry`, {}, auth(runKey.key)),
    ).resolves.toBeTruthy();
    const runRead = await browserError(backend.request('GET', '/api/v1/workflows', undefined, auth(runKey.key)));
    expect(runRead.status).toBe(403);
    expect(runRead.message).toBe('This API key does not have the "read" scope.');
    const runWrite = await browserError(backend.request('POST', '/api/v1/workflows', { name: 'No' }, auth(runKey.key)));
    expect(runWrite.status).toBe(403);
    expect(runWrite.message).toBe('This API key does not have the "write" scope.');

    const writeRead = await browserError(backend.request('GET', '/api/v1/workflows', undefined, auth(writeKey.key)));
    expect(writeRead.status).toBe(403);
    expect(writeRead.message).toBe('This API key does not have the "read" scope.');
    await expect(
      backend.request('PUT', `/api/v1/workflows/${workflowId}`, { tags: ['x'] }, auth(writeKey.key)),
    ).resolves.toBeTruthy();
    await expect(
      backend.request('POST', `/api/v1/workflows/${workflowId}/activate`, {}, auth(writeKey.key)),
    ).resolves.toBeTruthy();
    await expect(
      backend.request('POST', `/api/v1/workflows/${workflowId}/deactivate`, {}, auth(writeKey.key)),
    ).resolves.toBeTruthy();
    await expect(backend.request('DELETE', `/api/v1/workflows/${workflowId}`, undefined, auth(writeKey.key))).resolves.toBeTruthy();
    const writeRun = await browserError(backend.request('POST', `/api/v1/workflows/${workflowId}/run`, {}, auth(writeKey.key)));
    expect(writeRun.status).toBe(403);
    expect(writeRun.message).toBe('This API key does not have the "run" scope.');

    // Full key can read, write, and run.
    await expect(backend.request('GET', '/api/v1/workflows', undefined, auth(full.key))).resolves.toBeTruthy();
    const made = (await backend.request('POST', '/api/v1/workflows', { name: 'Full local' }, auth(full.key))) as {
      workflow: { id: string };
    };
    await expect(backend.request('POST', `/api/v1/workflows/${made.workflow.id}/run`, {}, auth(full.key))).resolves.toBeTruthy();
  });

  it('rejects expired browser keys with 401 and normalizes legacy local storage', async () => {
    const { storage, backend } = makeBackend();
    await backend.request('GET', '/api/workflows');
    const short = await createBrowserKey(backend, { name: 'Short', scopes: ['read'], expiresInDays: 1 });
    await expect(
      backend.request('GET', '/api/v1/workflows', undefined, { headers: { 'X-API-Key': short.key } }),
    ).resolves.toBeTruthy();

    const realNow = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(realNow + 2 * DAY_MS);
    const expired = await browserError(
      backend.request('GET', '/api/v1/workflows', undefined, { headers: { Authorization: `Bearer ${short.key}` } }),
    );
    expect(expired.status).toBe(401);
    expect(expired.message).toBe('This API key has expired.');
    const invalid = await browserError(
      backend.request('GET', '/api/v1/workflows', undefined, { headers: { Authorization: 'Bearer trm_wrong' } }),
    );
    expect(invalid.status).toBe(401);
    expect(invalid.message).toBe('Missing or invalid API key. Create a key under Developers.');
    vi.restoreAllMocks();

    // Simulate older browser storage with no scopes/expiresAt, plus one bad scope/expiry value.
    const raw = JSON.parse(storage.getItem('terressamation.browser.v1') ?? '{}') as {
      apiKeys?: { meta: Record<string, unknown>; hash: string }[];
    };
    expect(Array.isArray(raw.apiKeys)).toBe(true);
    const legacySecret = 'trm_browser-legacy-key-1234567890';
    const hash = createHash('sha256').update(legacySecret).digest('hex');
    raw.apiKeys = [
      {
        meta: { id: 'key_legacy', name: 'Legacy browser', prefix: legacySecret.slice(0, 12), createdAt: '2026-01-01T00:00:00.000Z' },
        hash,
      },
      {
        meta: {
          id: 'key_bad_scopes',
          name: 'Bad scopes',
          prefix: 'trm_bad',
          createdAt: '2026-01-01T00:00:00.000Z',
          scopes: ['read', 'admin'],
          expiresAt: 'not-a-date',
        },
        hash,
      },
      {
        meta: {
          id: 'key_empty_scopes',
          name: 'Empty scopes',
          prefix: 'trm_empty',
          createdAt: '2026-01-01T00:00:00.000Z',
          scopes: [],
          expiresAt: null,
        },
        hash,
      },
    ];
    storage.setItem('terressamation.browser.v1', JSON.stringify(raw));
    const reloaded = new BrowserStore(storage);
    const keys = reloaded.listApiKeys();
    const legacy = keys.find((key) => key.id === 'key_legacy');
    expect(legacy?.scopes).toEqual(ALL_SCOPES);
    expect(legacy?.expiresAt).toBeNull();
    expect(keys.find((key) => key.id === 'key_bad_scopes')).toMatchObject({ scopes: ['read'], expiresAt: null });
    expect(keys.find((key) => key.id === 'key_empty_scopes')?.scopes).toEqual(ALL_SCOPES);
    expect(reloaded.verifyApiKey(legacySecret)?.scopes).toEqual(ALL_SCOPES);

    const legacyBackend = new BrowserBackend(storage);
    await expect(
      legacyBackend.request('GET', '/api/v1/workflows', undefined, { headers: { Authorization: `Bearer ${legacySecret}` } }),
    ).resolves.toBeTruthy();
    await expect(
      legacyBackend.request('POST', '/api/v1/workflows', { name: 'Legacy write' }, { headers: { 'X-API-Key': legacySecret } }),
    ).resolves.toBeTruthy();
  });
});
