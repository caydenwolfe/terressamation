import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Express } from 'express';
import { createApp } from '../server/app';
import { Store } from '../server/store';
import { BrowserBackend } from '../src/lib/browser/backend';
import { memoryStorage } from '../src/lib/browser/store';
import {
  DEFAULT_HMAC_HEADER,
  hmacSha256Hex,
  normalizeHmacHeaderName,
  safeEqualText,
  verifyBasicAuth,
  verifyHmacSignature,
} from '../shared/webhook-auth';
import { exportN8nJson, exportTerressamationJson } from '../src/lib/n8n';
import { getNodeType } from '../shared/catalog';
import { getNodeDoc } from '../shared/node-docs';
import type { Execution, Workflow, WorkflowNode } from '../shared/types';

const STUDIO_KEY = 'studio-test-key-webhook-auth-123';
const AUTH = { Authorization: `Bearer ${STUDIO_KEY}` };
const HMAC_SECRET = 'hmac-secret-value-that-must-stay-hidden';
const BASIC_USER = 'alice';
const BASIC_PASS = 'pässwörd-✓-with:colon';

function nodeHmacHex(secret: string, body: string | Buffer): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

function basicHeader(username: string, password: string): string {
  return `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`;
}

function triggerNode(config: Record<string, unknown>): WorkflowNode {
  return {
    id: 'hook',
    type: 'trigger.webhook',
    name: 'Hook',
    position: { x: 0, y: 0 },
    config,
  };
}

function markNode(): WorkflowNode {
  return {
    id: 'mark',
    type: 'core.set',
    name: 'Mark',
    position: { x: 260, y: 0 },
    config: { fields: [{ name: 'seen', value: 'yes' }] },
  };
}

const EDGES = [{ id: 'e1', source: 'hook', sourceHandle: 'main', target: 'mark', targetHandle: 'main' }];

describe('webhook auth helpers', () => {
  it('computes HMAC-SHA256 hex matching Node crypto, including unicode bodies', async () => {
    const body = JSON.stringify({ name: 'Zoë ✓', count: 2 });
    expect(await hmacSha256Hex('secret-1', body)).toBe(nodeHmacHex('secret-1', body));
    expect(await hmacSha256Hex('sëcret-✓', Buffer.from(body, 'utf8'))).toBe(
      nodeHmacHex('sëcret-✓', Buffer.from(body, 'utf8')),
    );
  });

  it('verifies sha256= and plain hex signatures, case-insensitively', async () => {
    const body = '{"hello":"world"}';
    const hex = nodeHmacHex('top-secret', body);
    expect(await verifyHmacSignature({ secret: 'top-secret', rawBody: body, headerValue: `sha256=${hex}` })).toEqual({ ok: true });
    expect(await verifyHmacSignature({ secret: 'top-secret', rawBody: body, headerValue: `SHA256 = ${hex.toUpperCase()}` })).toEqual({ ok: true });
    expect(await verifyHmacSignature({ secret: 'top-secret', rawBody: body, headerValue: hex.toUpperCase() })).toEqual({ ok: true });
    expect(await verifyHmacSignature({ secret: 'top-secret', rawBody: Buffer.from(body), headerValue: hex })).toEqual({ ok: true });
  });

  it('rejects missing, malformed, and mismatched HMAC signatures without leaking secrets', async () => {
    const body = '{"hello":"world"}';
    const hex = nodeHmacHex('top-secret', body);
    expect(await verifyHmacSignature({ secret: 'top-secret', rawBody: body, headerValue: '' })).toEqual({ ok: false, reason: 'missing' });
    expect(await verifyHmacSignature({ secret: 'top-secret', rawBody: body, headerValue: '   ' })).toEqual({ ok: false, reason: 'missing' });
    expect(await verifyHmacSignature({ secret: '', rawBody: body, headerValue: `sha256=${hex}` })).toEqual({ ok: false, reason: 'no_secret' });
    expect(await verifyHmacSignature({ secret: 'top-secret', rawBody: body, headerValue: 'sha512=abc' })).toEqual({ ok: false, reason: 'malformed' });
    expect(await verifyHmacSignature({ secret: 'top-secret', rawBody: body, headerValue: hex.slice(0, 40) })).toEqual({ ok: false, reason: 'malformed' });
    expect(await verifyHmacSignature({ secret: 'top-secret', rawBody: body, headerValue: `sha256=${'z'.repeat(64)}` })).toEqual({ ok: false, reason: 'malformed' });
    const wrong = nodeHmacHex('other-secret', body);
    const mismatch = await verifyHmacSignature({ secret: 'top-secret', rawBody: body, headerValue: wrong });
    expect(mismatch).toEqual({ ok: false, reason: 'mismatch' });
    expect(JSON.stringify(mismatch)).not.toContain('top-secret');
    expect(await verifyHmacSignature({ secret: 'top-secret', rawBody: `${body} `, headerValue: `sha256=${hex}` })).toEqual({ ok: false, reason: 'mismatch' });
  });

  it('verifies Basic auth headers, including unicode and colons in passwords', async () => {
    expect(
      await verifyBasicAuth({ username: BASIC_USER, password: BASIC_PASS, headerValue: basicHeader(BASIC_USER, BASIC_PASS) }),
    ).toEqual({ ok: true });
    expect(
      await verifyBasicAuth({ username: 'user', password: 'pass', headerValue: basicHeader('user', 'pass') }),
    ).toEqual({ ok: true });
    expect(await safeEqualText('same', 'same')).toBe(true);
    expect(await safeEqualText('same', 'diff')).toBe(false);
    expect(
      await verifyBasicAuth({ username: 'user', password: 'pass', headerValue: `basic ${Buffer.from('user:pass').toString('base64')}` }),
    ).toEqual({ ok: true });
    expect(await verifyBasicAuth({ username: 'user', password: 'pass', headerValue: basicHeader('user', 'wrong') })).toEqual({ ok: false, reason: 'mismatch' });
    expect(await verifyBasicAuth({ username: 'user', password: 'pass', headerValue: basicHeader('other', 'pass') })).toEqual({ ok: false, reason: 'mismatch' });
    expect(await verifyBasicAuth({ username: 'user', password: 'pass', headerValue: '' })).toEqual({ ok: false, reason: 'missing' });
    expect(await verifyBasicAuth({ username: 'user', password: 'pass', headerValue: 'Bearer abc' })).toEqual({ ok: false, reason: 'malformed' });
    expect(await verifyBasicAuth({ username: 'user', password: 'pass', headerValue: 'Basic !!!not-base64!!!' })).toEqual({ ok: false, reason: 'malformed' });
    expect(await verifyBasicAuth({ username: 'user', password: 'pass', headerValue: `Basic ${Buffer.from('no-colon').toString('base64')}` })).toEqual({ ok: false, reason: 'malformed' });
    expect(await verifyBasicAuth({ username: 'user', password: 'pass', headerValue: `Basic ${Buffer.from([0xff, 0xfe, 0x3a]).toString('base64')}` })).toEqual({ ok: false, reason: 'malformed' });
    expect(await verifyBasicAuth({ username: '', password: 'pass', headerValue: basicHeader('user', 'pass') })).toEqual({ ok: false, reason: 'no_credentials' });
    expect(await verifyBasicAuth({ username: 'user', password: '', headerValue: basicHeader('user', 'pass') })).toEqual({ ok: false, reason: 'no_credentials' });
  });

  it('normalizes HMAC header names and falls back to the default', () => {
    expect(normalizeHmacHeaderName(' X-My-Signature ')).toBe('X-My-Signature');
    expect(normalizeHmacHeaderName('')).toBe(DEFAULT_HMAC_HEADER);
    expect(normalizeHmacHeaderName('bad header')).toBe(DEFAULT_HMAC_HEADER);
    expect(normalizeHmacHeaderName('bad:header')).toBe(DEFAULT_HMAC_HEADER);
    expect(normalizeHmacHeaderName('x'.repeat(81))).toBe(DEFAULT_HMAC_HEADER);
  });
});

describe('webhook auth catalog and docs', () => {
  it('adds Basic and HMAC modes with conditional required fields', () => {
    const def = getNodeType('trigger.webhook');
    expect(def).toBeTruthy();
    const auth = def?.fields.find((field) => field.key === 'auth');
    expect(auth?.options?.map((option) => option.value)).toEqual(['none', 'header', 'basic', 'hmac']);
    const modes = ['basicUsername', 'basicPassword', 'hmacSecret'];
    for (const key of modes) {
      const field = def?.fields.find((entry) => entry.key === key);
      expect(field?.required, key).toBe(true);
      expect(field?.showIf?.equals, key).toEqual([key.startsWith('hmac') ? 'hmac' : 'basic']);
      expect(def?.defaults[key], key).toBe('');
    }
    const hmacHeader = def?.fields.find((entry) => entry.key === 'hmacHeader');
    expect(hmacHeader?.defaultValue).toBe(DEFAULT_HMAC_HEADER);
    expect(def?.defaults.auth).toBe('none');
    const doc = getNodeDoc('trigger.webhook');
    expect(doc?.howItWorks).toContain('HMAC-SHA256');
    expect(doc?.howItWorks).toContain('Basic');
    expect(doc?.code).toContain('shared/webhook-auth.ts');
  });

  it('documents the new modes in the local tester and docs', () => {
    const tester = fs.readFileSync(path.resolve('src/pages/WebhookTester.tsx'), 'utf8');
    for (const id of ['wt-extra-headers', 'wt-hmac-secret', 'wt-hmac-header']) {
      expect(tester).toContain(`id="${id}"`);
      expect(tester).toContain(`htmlFor="${id}"`);
    }
    expect(tester).toContain('hmacSha256Hex');
    expect(tester).toContain('hmacSha256Hex(hmacSecret, rawBodyText)');
    expect(tester).toContain("method === 'GET'");
    const nodesDoc = fs.readFileSync(path.resolve('docs/NODES.md'), 'utf8');
    expect(nodesDoc).toContain('HMAC-SHA256');
    expect(nodesDoc).toContain('basicUsername');
    expect(nodesDoc).toContain('hmacSecret');
    const features = fs.readFileSync(path.resolve('docs/FEATURES.md'), 'utf8');
    expect(features).toContain('HTTP Basic');
    expect(features).toContain('HMAC-SHA256 signatures');
  });
});

describe('server webhook authentication', () => {
  let dir: string;
  let store: Store;
  let app: Express;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'terressamation-webhook-auth-'));
    store = new Store(dir);
    app = createApp(store, { accessKey: STUDIO_KEY });
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function createActiveWorkflow(name: string, config: Record<string, unknown>): Promise<void> {
    const created = await request(app)
      .post('/api/workflows')
      .set(AUTH)
      .send({ name, workflow: { nodes: [triggerNode(config), markNode()], edges: EDGES } });
    expect(created.status).toBe(201);
    const saved = await request(app)
      .put(`/api/workflows/${created.body.workflow.id}`)
      .set(AUTH)
      .send({ active: true });
    expect(saved.status).toBe(200);
  }

  it('keeps legacy header-token auth behavior and messages', async () => {
    await createActiveWorkflow('Legacy hook', {
      path: 'legacy-hook',
      method: 'POST',
      auth: 'header',
      authHeader: 'X-Hook-Secret',
      authToken: 'legacy-token-123',
    });
    const missing = await request(app).post('/api/webhooks/legacy-hook').send({ ping: true });
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({
      error: 'Webhook auth failed. Send the shared secret in the X-Hook-Secret header.',
    });
    const wrong = await request(app)
      .post('/api/webhooks/legacy-hook')
      .set('X-Hook-Secret', 'wrong')
      .send({ ping: true });
    expect(wrong.status).toBe(401);
    const ok = await request(app)
      .post('/api/webhooks/legacy-hook')
      .set('X-Hook-Secret', 'legacy-token-123')
      .send({ ping: true });
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);
    expect(JSON.stringify(missing.body)).not.toContain('legacy-token-123');

    await createActiveWorkflow('Unconfigured header hook', {
      path: 'no-token-hook',
      method: 'POST',
      auth: 'header',
      authHeader: 'X-Hook-Secret',
      authToken: '',
    });
    const unconfigured = await request(app).post('/api/webhooks/no-token-hook').send({});
    expect(unconfigured.status).toBe(401);
    expect(unconfigured.body).toEqual({
      error: 'This webhook requires a secret token, but none is configured in the workflow.',
    });
  });

  it('requires HTTP Basic auth when configured', async () => {
    await createActiveWorkflow('Basic hook', {
      path: 'basic-hook',
      method: 'POST',
      auth: 'basic',
      basicUsername: BASIC_USER,
      basicPassword: BASIC_PASS,
    });

    const missing = await request(app).post('/api/webhooks/basic-hook').send({ ping: true });
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: 'Webhook authentication failed.' });
    expect(missing.headers['www-authenticate']).toBe('Basic realm="Terressamation webhook"');

    const wrong = await request(app)
      .post('/api/webhooks/basic-hook')
      .set('Authorization', basicHeader(BASIC_USER, 'wrong-password'))
      .send({ ping: true });
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual({ error: 'Webhook authentication failed.' });

    const wrongScheme = await request(app)
      .post('/api/webhooks/basic-hook')
      .set('Authorization', 'Bearer not-basic')
      .send({ ping: true });
    expect(wrongScheme.status).toBe(401);
    expect(wrongScheme.body).toEqual({ error: 'Webhook authentication failed.' });

    const ok = await request(app)
      .post('/api/webhooks/basic-hook')
      .set('Authorization', basicHeader(BASIC_USER, BASIC_PASS))
      .send({ ping: true });
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);
    const executionId = ok.body.executionId as string;
    const run = await request(app).get(`/api/executions/${executionId}`).set(AUTH);
    expect(run.status).toBe(200);
    const serialized = JSON.stringify(run.body);
    expect(serialized).not.toContain(BASIC_PASS);
    expect(serialized).not.toContain(Buffer.from(`${BASIC_USER}:${BASIC_PASS}`).toString('base64'));

    await createActiveWorkflow('Unconfigured basic hook', {
      path: 'basic-empty-hook',
      method: 'POST',
      auth: 'basic',
      basicUsername: '',
      basicPassword: '',
    });
    const unconfigured = await request(app)
      .post('/api/webhooks/basic-empty-hook')
      .set('Authorization', basicHeader('user', 'pass'))
      .send({});
    expect(unconfigured.status).toBe(401);
    expect(unconfigured.body).toEqual({
      error: 'This webhook requires Basic auth, but no username and password are configured in the workflow.',
    });
  });

  it('verifies HMAC-SHA256 signatures over the exact raw body', async () => {
    await createActiveWorkflow('HMAC hook', {
      path: 'hmac-hook',
      method: 'POST',
      auth: 'hmac',
      hmacSecret: HMAC_SECRET,
    });
    const rawBody = '{\n  "hello": "world",\n  "symbol": "✓",\n  "count": 2\n}';
    const signature = nodeHmacHex(HMAC_SECRET, rawBody);

    const missing = await request(app)
      .post('/api/webhooks/hmac-hook')
      .set('Content-Type', 'application/json')
      .send(rawBody);
    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({ error: 'Webhook signature verification failed.' });

    const wrong = await request(app)
      .post('/api/webhooks/hmac-hook')
      .set('Content-Type', 'application/json')
      .set(DEFAULT_HMAC_HEADER, `sha256=${nodeHmacHex('other-secret', rawBody)}`)
      .send(rawBody);
    expect(wrong.status).toBe(401);
    expect(wrong.body).toEqual({ error: 'Webhook signature verification failed.' });

    // Signature matches the compact form, but the server must verify the exact bytes sent.
    const tampered = await request(app)
      .post('/api/webhooks/hmac-hook')
      .set('Content-Type', 'application/json')
      .set(DEFAULT_HMAC_HEADER, `sha256=${nodeHmacHex(HMAC_SECRET, JSON.stringify(JSON.parse(rawBody)))}`)
      .send(rawBody);
    expect(tampered.status).toBe(401);
    expect(tampered.body).toEqual({ error: 'Webhook signature verification failed.' });
    expect(store.listExecutions()).toHaveLength(0);

    const ok = await request(app)
      .post('/api/webhooks/hmac-hook')
      .set('Content-Type', 'application/json')
      .set(DEFAULT_HMAC_HEADER, `sha256=${signature}`)
      .send(rawBody);
    expect(ok.status).toBe(200);
    expect(ok.body.ok).toBe(true);
    expect(store.listExecutions()).toHaveLength(1);

    // Plain uppercase hex is accepted too.
    const plain = await request(app)
      .post('/api/webhooks/hmac-hook')
      .set('Content-Type', 'application/json')
      .set(DEFAULT_HMAC_HEADER, signature.toUpperCase())
      .send(rawBody);
    expect(plain.status).toBe(200);

    const run = await request(app).get(`/api/executions/${ok.body.executionId}`).set(AUTH);
    expect(run.status).toBe(200);
    const serialized = JSON.stringify(run.body);
    expect(serialized).not.toContain(HMAC_SECRET);
    expect(serialized).not.toContain(signature);
    const trigger = (run.body.execution as Execution).steps.find((step) => step.nodeId === 'hook');
    const headers = (trigger?.output?.main?.[0]?.json as { headers?: Record<string, string> } | undefined)?.headers;
    expect(headers?.['x-terressamation-signature']).toBe('[redacted]');

    await createActiveWorkflow('HMAC custom header hook', {
      path: 'hmac-custom-hook',
      method: 'POST',
      auth: 'hmac',
      hmacSecret: HMAC_SECRET,
      hmacHeader: 'X-Custom-Signature',
    });
    const customBody = '{"custom":true}';
    const customSig = nodeHmacHex(HMAC_SECRET, customBody);
    const wrongHeaderName = await request(app)
      .post('/api/webhooks/hmac-custom-hook')
      .set('Content-Type', 'application/json')
      .set(DEFAULT_HMAC_HEADER, customSig)
      .send(customBody);
    expect(wrongHeaderName.status).toBe(401);
    const customOk = await request(app)
      .post('/api/webhooks/hmac-custom-hook')
      .set('Content-Type', 'application/json')
      .set('X-Custom-Signature', `sha256=${customSig}`)
      .send(customBody);
    expect(customOk.status).toBe(200);

    await createActiveWorkflow('HMAC empty secret hook', {
      path: 'hmac-empty-hook',
      method: 'POST',
      auth: 'hmac',
      hmacSecret: '',
    });
    const unconfigured = await request(app)
      .post('/api/webhooks/hmac-empty-hook')
      .set(DEFAULT_HMAC_HEADER, signature)
      .send(rawBody);
    expect(unconfigured.status).toBe(401);
    expect(unconfigured.body).toEqual({
      error: 'This webhook requires an HMAC signature, but no secret is configured in the workflow.',
    });
  });

  it('allows signature and auth headers in CORS preflight', async () => {
    const preflight = await request(app).options('/api/webhooks/any-hook');
    expect(preflight.status).toBe(204);
    expect(String(preflight.headers['access-control-allow-headers'])).toContain('X-Terressamation-Signature');
    expect(String(preflight.headers['access-control-allow-headers'])).toContain('Authorization');

    await createActiveWorkflow('Custom CORS header hook', {
      path: 'cors-custom-hook',
      method: 'POST',
      auth: 'header',
      authHeader: 'X-Custom-Hook-Token',
      authToken: 'cors-secret-token',
    });
    await createActiveWorkflow('Custom CORS signature hook', {
      path: 'cors-custom-hook',
      method: 'POST',
      auth: 'hmac',
      hmacSecret: 'cors-secret-signing-key',
      hmacHeader: 'X-Custom-Hook-Signature',
    });
    const custom = await request(app)
      .options('/api/webhooks/cors-custom-hook')
      .set('Origin', 'https://app.example')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'x-custom-hook-token, x-custom-hook-signature');
    expect(custom.status).toBe(204);
    const allowed = String(custom.headers['access-control-allow-headers']);
    expect(allowed).toContain('X-Custom-Hook-Token');
    expect(allowed).toContain('X-Custom-Hook-Signature');

    // Custom headers configured on another path do not widen this path's preflight.
    const other = await request(app).options('/api/webhooks/any-hook');
    expect(String(other.headers['access-control-allow-headers'])).not.toContain('X-Custom-Hook-Token');
  });

  it('keeps open webhooks working', async () => {
    await createActiveWorkflow('Open hook', {
      path: 'open-hook',
      method: 'POST',
      auth: 'none',
    });
    const res = await request(app).post('/api/webhooks/open-hook').send({ ping: true });
    expect(res.status).toBe(200);
  });
});

describe('browser webhook authentication parity', () => {
  async function createActiveWorkflow(
    backend: BrowserBackend,
    name: string,
    config: Record<string, unknown>,
  ): Promise<Workflow> {
    const created = (await backend.request('POST', '/api/workflows', {
      name,
      workflow: { nodes: [triggerNode(config), markNode()], edges: EDGES },
    })) as { workflow: Workflow };
    const saved = (await backend.request('PUT', `/api/workflows/${created.workflow.id}`, { active: true })) as {
      workflow: Workflow;
    };
    return saved.workflow;
  }

  it('enforces Basic auth and redacts the Authorization header', async () => {
    const storage = memoryStorage();
    const backend = new BrowserBackend(storage);
    await createActiveWorkflow(backend, 'Local basic', {
      path: 'local-basic',
      method: 'POST',
      auth: 'basic',
      basicUsername: BASIC_USER,
      basicPassword: BASIC_PASS,
    });

    await expect(backend.request('POST', '/api/webhooks/local-basic', { ping: true })).rejects.toMatchObject({
      status: 401,
      message: 'Webhook authentication failed.',
    });
    await expect(
      backend.request('POST', '/api/webhooks/local-basic', { ping: true }, {
        headers: { Authorization: basicHeader(BASIC_USER, 'wrong') },
      }),
    ).rejects.toMatchObject({ status: 401, message: 'Webhook authentication failed.' });

    const ok = (await backend.request('POST', '/api/webhooks/local-basic', { ping: true }, {
      headers: { Authorization: basicHeader(BASIC_USER, BASIC_PASS), 'X-Trace': 'trace-1' },
    })) as { ok: boolean; executionId: string };
    expect(ok.ok).toBe(true);
    const detail = (await backend.request('GET', `/api/executions/${ok.executionId}`)) as { execution: Execution };
    expect(JSON.stringify(detail.execution)).not.toContain(BASIC_PASS);
    expect(JSON.stringify(detail.execution)).not.toContain('Basic ');
    const trigger = detail.execution.steps.find((step) => step.nodeId === 'hook');
    const headers = (trigger?.output?.main?.[0]?.json as { headers?: Record<string, string> } | undefined)?.headers;
    expect(headers?.authorization).toBe('[redacted]');
    expect(headers?.['x-trace']).toBe('trace-1');

    await createActiveWorkflow(backend, 'Local basic empty', {
      path: 'local-basic-empty',
      method: 'POST',
      auth: 'basic',
      basicUsername: '',
      basicPassword: '',
    });
    await expect(
      backend.request('POST', '/api/webhooks/local-basic-empty', {}, { headers: { Authorization: basicHeader('u', 'p') } }),
    ).rejects.toMatchObject({
      status: 401,
      message: 'This webhook requires Basic auth, but no username and password are configured in the workflow.',
    });
  });

  it('enforces HMAC signatures over the compact JSON body and redacts the signature header', async () => {
    const storage = memoryStorage();
    const backend = new BrowserBackend(storage);
    await createActiveWorkflow(backend, 'Local hmac', {
      path: 'local-hmac',
      method: 'POST',
      auth: 'hmac',
      hmacSecret: HMAC_SECRET,
    });
    const body = { hello: 'world', nested: { count: 2 }, symbol: '✓' };
    const rawBody = JSON.stringify(body);
    const signature = nodeHmacHex(HMAC_SECRET, rawBody);

    await expect(backend.request('POST', '/api/webhooks/local-hmac', body)).rejects.toMatchObject({
      status: 401,
      message: 'Webhook signature verification failed.',
    });
    await expect(
      backend.request('POST', '/api/webhooks/local-hmac', body, { headers: { [DEFAULT_HMAC_HEADER]: `sha256=${'0'.repeat(64)}` } }),
    ).rejects.toMatchObject({ status: 401, message: 'Webhook signature verification failed.' });
    await expect(
      backend.request('POST', '/api/webhooks/local-hmac', { ...body, extra: true }, { headers: { [DEFAULT_HMAC_HEADER]: `sha256=${signature}` } }),
    ).rejects.toMatchObject({ status: 401, message: 'Webhook signature verification failed.' });

    const ok = (await backend.request('POST', '/api/webhooks/local-hmac', body, {
      headers: { [DEFAULT_HMAC_HEADER]: `sha256=${signature}` },
    })) as { ok: boolean; executionId: string };
    expect(ok.ok).toBe(true);
    const detail = (await backend.request('GET', `/api/executions/${ok.executionId}`)) as { execution: Execution };
    expect(JSON.stringify(detail.execution)).not.toContain(HMAC_SECRET);
    expect(JSON.stringify(detail.execution)).not.toContain(signature);
    const trigger = detail.execution.steps.find((step) => step.nodeId === 'hook');
    const headers = (trigger?.output?.main?.[0]?.json as { headers?: Record<string, string> } | undefined)?.headers;
    expect(headers?.['x-terressamation-signature']).toBe('[redacted]');

    await createActiveWorkflow(backend, 'Local hmac custom', {
      path: 'local-hmac-custom',
      method: 'POST',
      auth: 'hmac',
      hmacSecret: HMAC_SECRET,
      hmacHeader: 'X-My-Signature',
    });
    const customOk = (await backend.request('POST', '/api/webhooks/local-hmac-custom', body, {
      headers: { 'X-My-Signature': signature },
    })) as { ok: boolean };
    expect(customOk.ok).toBe(true);

    await createActiveWorkflow(backend, 'Local hmac empty', {
      path: 'local-hmac-empty',
      method: 'POST',
      auth: 'hmac',
      hmacSecret: '',
    });
    await expect(
      backend.request('POST', '/api/webhooks/local-hmac-empty', body, { headers: { [DEFAULT_HMAC_HEADER]: signature } }),
    ).rejects.toMatchObject({
      status: 401,
      message: 'This webhook requires an HMAC signature, but no secret is configured in the workflow.',
    });
  });
});

describe('webhook secret export scrubbing', () => {
  it('removes authToken, basicPassword, and hmacSecret from both export formats', () => {
    const workflow: Workflow = {
      id: 'wf_webhook_export',
      name: 'Webhook export',
      description: '',
      active: false,
      tags: [],
      nodes: [
        {
          id: 'hook',
          type: 'trigger.webhook',
          name: 'Hook',
          position: { x: 0, y: 0 },
          config: {
            path: 'export-hook',
            method: 'POST',
            auth: 'hmac',
            authHeader: 'X-Webhook-Token',
            authToken: 'EXPORT_AUTH_TOKEN_SECRET_1',
            basicUsername: 'export-user',
            basicPassword: 'EXPORT_BASIC_PASSWORD_SECRET_2',
            hmacSecret: 'EXPORT_HMAC_SECRET_3',
            hmacHeader: 'X-Custom-Signature',
          },
        },
      ],
      edges: [],
      settings: {},
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const n8n = exportN8nJson(workflow);
    const terressamation = exportTerressamationJson(workflow);
    for (const secret of [
      'EXPORT_AUTH_TOKEN_SECRET_1',
      'EXPORT_BASIC_PASSWORD_SECRET_2',
      'EXPORT_HMAC_SECRET_3',
    ]) {
      expect(n8n, `n8n export leaked ${secret}`).not.toContain(secret);
      expect(terressamation, `Terressamation export leaked ${secret}`).not.toContain(secret);
    }
    expect(n8n).not.toContain('"basicPassword"');
    expect(n8n).not.toContain('"hmacSecret"');
    expect(terressamation).not.toContain('"basicPassword"');
    expect(terressamation).not.toContain('"hmacSecret"');
  });
});
