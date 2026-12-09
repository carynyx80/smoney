import { describe, expect, it } from 'vitest';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { decrypt, encrypt, hashPhone, pkceChallenge, safeEqual, signWebhook, stableStringify, verifyWebhookSignature } from './crypto';
import { checkCsrf, hasScope, isApiKeyToken, requireApiKey, requireApiKeyOnly } from './auth';
import { signAccessToken, verifyAccessToken } from './session';
import { MemoryIdempotencyStore, setIdempotencyStore, withIdempotency } from './idempotency';
import { loadEnv } from '../env';
import { safeRedirectPath } from '../routes/auth';

describe('webhook signatures', () => {
  const secret = 'whsec_test_secret';
  const body = JSON.stringify({ id: 'evt_1', type: 'payment.created', data: { amount: '25.00' } });

  it('signs as t=<unix>,v1=<hex hmac of "t.body"> and verifies', () => {
    const ts = 1_700_000_000;
    const header = signWebhook(secret, ts, body);
    expect(header).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(secret, header, body, 300, ts * 1000)).toBe(true);
    expect(verifyWebhookSignature(secret, header, body, 300, ts)).toBe(true); // seconds accepted too
  });

  it('rejects a tampered body, wrong secret, missing or malformed header', () => {
    const ts = 1_700_000_000;
    const header = signWebhook(secret, ts, body);
    expect(verifyWebhookSignature(secret, header, body.replace('25.00', '2500.00'), 300, ts * 1000)).toBe(false);
    expect(verifyWebhookSignature('other', header, body, 300, ts * 1000)).toBe(false);
    expect(verifyWebhookSignature(secret, undefined, body, 300, ts * 1000)).toBe(false);
    expect(verifyWebhookSignature(secret, 'garbage', body, 300, ts * 1000)).toBe(false);
  });

  it('enforces the 5 minute replay window both ways', () => {
    const ts = 1_700_000_000;
    const header = signWebhook(secret, ts, body);
    expect(verifyWebhookSignature(secret, header, body, 300, (ts + 299) * 1000)).toBe(true);
    expect(verifyWebhookSignature(secret, header, body, 300, (ts + 301) * 1000)).toBe(false);
    expect(verifyWebhookSignature(secret, header, body, 300, (ts - 301) * 1000)).toBe(false);
  });
});

describe('crypto helpers', () => {
  it('AES-256-GCM round trip with random IVs; tampering fails', () => {
    const a = encrypt('{"accountNumber":"0123456789"}');
    const b = encrypt('{"accountNumber":"0123456789"}');
    expect(a).not.toBe(b);
    expect(decrypt(a)).toBe('{"accountNumber":"0123456789"}');
    const parts = a.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decrypt(parts.join('.'))).toThrow();
  });
  it('safeEqual, hashPhone normalisation, PKCE, stable JSON', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
    expect(hashPhone('+234 801 234 5678')).toBe(hashPhone('2348012345678'));
    expect(hashPhone('+2348012345678')).not.toContain('2348012345678');
    // RFC 7636 appendix B example
    expect(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
    expect(stableStringify({ b: 1, a: { d: 2n, c: [1, 'x'] } })).toBe(stableStringify({ a: { c: [1, 'x'], d: 2n }, b: 1 }));
  });
});

describe('API key scopes', () => {
  const req = (apiKey?: { scopes: string[] }, user = true) => ({ user: user ? { id: 'u1' } : undefined, apiKey: apiKey ? { id: 'k1', mode: 'SANDBOX', prefix: 'sm_test_abcd', ...apiKey } : undefined }) as unknown as FastifyRequest;
  const run = async (h: ReturnType<typeof requireApiKey>, r: FastifyRequest) => (h as unknown as (r: FastifyRequest) => Promise<void>)(r);

  it('recognises key prefixes', () => {
    expect(isApiKeyToken('sm_test_x')).toBe(true);
    expect(isApiKeyToken('sm_live_x')).toBe(true);
    expect(isApiKeyToken('sma.payload.sig')).toBe(false);
  });
  it('hasScope: exact scope, write implies read, sessions hold all scopes', () => {
    expect(hasScope({ scopes: ['payments:write'] }, 'payments:write')).toBe(true);
    expect(hasScope({ scopes: ['read'] }, 'payments:write')).toBe(false);
    expect(hasScope({ scopes: ['links:write'] }, 'read')).toBe(true);
    expect(hasScope({ scopes: ['read'] }, 'webhooks:write')).toBe(false);
    expect(hasScope(undefined, 'webhooks:write')).toBe(true);
  });
  it('requireApiKey refuses missing scope with 403 insufficient_scope and no auth with 401', async () => {
    await expect(run(requireApiKey('payments:write'), req({ scopes: ['read'] }))).rejects.toMatchObject({ status: 403, code: 'insufficient_scope' });
    await expect(run(requireApiKey('payments:write'), req({ scopes: ['payments:write'] }))).resolves.toBeUndefined();
    await expect(run(requireApiKey('read'), req(undefined, false))).rejects.toMatchObject({ status: 401 });
    await expect(run(requireApiKey('read'), req(undefined, true))).resolves.toBeUndefined();
  });
  it('requireApiKeyOnly refuses app sessions', async () => {
    await expect(run(requireApiKeyOnly('read'), req(undefined, true))).rejects.toMatchObject({ status: 401, code: 'invalid_api_key' });
    await expect(run(requireApiKeyOnly('read'), req({ scopes: ['read'] }))).resolves.toBeUndefined();
  });
});

describe('sessions and CSRF', () => {
  it('access tokens verify, expire after 15 minutes and reject tampering', () => {
    const now = Date.now();
    const t = signAccessToken({ sub: 'user_1', sid: 'sess_1' }, now);
    expect(verifyAccessToken(t, now)?.sub).toBe('user_1');
    expect(verifyAccessToken(t, now + 15 * 60 * 1000 + 1)).toBeNull();
    const [p, payload, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ sub: 'admin', sid: 'sess_1', iat: 0, exp: 9e9 })).toString('base64url');
    expect(verifyAccessToken(`${p}.${forged}.${sig}`, now)).toBeNull();
    expect(verifyAccessToken(`${p}.${payload}.${'0'.repeat(64)}`, now)).toBeNull();
    expect(verifyAccessToken('sm_test_abc', now)).toBeNull();
  });
  it('cookie mutations need x-csrf-token == sm_csrf; GET does not', () => {
    const r = (method: string, cookie?: string, header?: string) => ({ method, cookies: cookie ? { sm_csrf: cookie } : {}, headers: header ? { 'x-csrf-token': header } : {} }) as unknown as FastifyRequest;
    expect(() => checkCsrf(r('GET'))).not.toThrow();
    expect(() => checkCsrf(r('POST', 'tok', 'tok'))).not.toThrow();
    expect(() => checkCsrf(r('POST', 'tok', 'nope'))).toThrow(/Security check/);
    expect(() => checkCsrf(r('DELETE', 'tok'))).toThrow();
    expect(() => checkCsrf(r('POST'))).toThrow();
  });
  it('OAuth redirect allow-list', () => {
    const allowed = ['http://localhost:3000'];
    expect(safeRedirectPath('/app/send', allowed)).toBe('/app/send');
    expect(safeRedirectPath('//evil.com/x', allowed)).toBe('/app');
    expect(safeRedirectPath('/\\evil.com', allowed)).toBe('/app');
    expect(safeRedirectPath('https://evil.com/app', allowed)).toBe('/app');
    expect(safeRedirectPath('http://localhost:3000/claim/abc?x=1', allowed)).toBe('/claim/abc?x=1');
    expect(safeRedirectPath(undefined, allowed)).toBe('/app');
  });
});

describe('idempotency', () => {
  function fakeReply() {
    const r = { statusCode: 200, body: undefined as unknown, headers: {} as Record<string, string> };
    const reply = {
      code(n: number) { r.statusCode = n; return reply; },
      send(b: unknown) { r.body = b; return reply; },
      header(k: string, v: string) { r.headers[k] = v; return reply; },
    };
    return { reply: reply as unknown as FastifyReply, r };
  }
  const request = (body: unknown, key?: string) => ({ headers: key ? { 'idempotency-key': key } : {}, body, params: {}, user: { id: 'u1' }, ledgerMode: 'LIVE', ip: '1.1.1.1' }) as unknown as FastifyRequest;

  it('requires the header, replays the same body, and returns 422 for a different body', async () => {
    setIdempotencyStore(new MemoryIdempotencyStore());
    let calls = 0;
    const handler = async () => ({ id: `pay_${++calls}`, amount: 25n });
    await expect(withIdempotency(request({ amount: '25.00' }), fakeReply().reply, 'payments', handler)).rejects.toMatchObject({ status: 400, code: 'idempotency_key_required' });

    const a = fakeReply();
    await withIdempotency(request({ amount: '25.00', to: { handle: 'x', platform: 'x' } }, 'k1'), a.reply, 'payments', handler, 201);
    const b = fakeReply();
    await withIdempotency(request({ to: { platform: 'x', handle: 'x' }, amount: '25.00' }, 'k1'), b.reply, 'payments', handler, 201);
    expect(calls).toBe(1);
    expect(a.r.statusCode).toBe(201);
    expect(b.r.statusCode).toBe(201);
    expect(b.r.body).toEqual(a.r.body);
    expect(a.r.body).toEqual({ id: 'pay_1', amount: '25' }); // BigInt-safe
    expect(b.r.headers['idempotent-replayed']).toBe('true');

    await expect(withIdempotency(request({ amount: '26.00' }, 'k1'), fakeReply().reply, 'payments', handler)).rejects.toMatchObject({ status: 422, code: 'idempotency_mismatch' });
  });

  it('a failed handler releases the key so a retry runs again', async () => {
    setIdempotencyStore(new MemoryIdempotencyStore());
    let n = 0;
    const flaky = async () => {
      if (++n === 1) throw new Error('boom');
      return { ok: true };
    };
    await expect(withIdempotency(request({ a: 1 }, 'k2'), fakeReply().reply, 'x', flaky)).rejects.toThrow('boom');
    const ok = fakeReply();
    await withIdempotency(request({ a: 1 }, 'k2'), ok.reply, 'x', flaky);
    expect(ok.r.body).toEqual({ ok: true });
  });

  it('a concurrent duplicate is refused while the first is running', async () => {
    setIdempotencyStore(new MemoryIdempotencyStore());
    let release!: () => void;
    const slow = () => new Promise<{ ok: boolean }>((res) => (release = () => res({ ok: true })));
    const first = withIdempotency(request({ a: 1 }, 'k3'), fakeReply().reply, 'x', slow);
    await new Promise((r) => setTimeout(r, 5));
    await expect(withIdempotency(request({ a: 1 }, 'k3'), fakeReply().reply, 'x', slow)).rejects.toMatchObject({ status: 409 });
    release();
    await first;
  });
});

describe('env', () => {
  it('paper mode gets safe defaults; production non-paper requires secrets', () => {
    const e = loadEnv({ NODE_ENV: 'test' }, () => undefined);
    expect(e.PAPER_MODE).toBe(true);
    expect(e.SESSION_SECRET.length).toBeGreaterThan(20);
    expect(e.corsOrigins).toContain('http://localhost:3000');
    expect(() => loadEnv({ NODE_ENV: 'production', PAPER_MODE: 'false' }, () => undefined)).toThrow(/SESSION_SECRET/);
    expect(() => loadEnv({ NODE_ENV: 'production', PAPER_MODE: 'false', SESSION_SECRET: 'change-me-x', APP_ENCRYPTION_KEY: 'a'.repeat(40), PHONE_HASH_PEPPER: 'b'.repeat(40) }, () => undefined)).toThrow(/SESSION_SECRET/);
    expect(loadEnv({ NODE_ENV: 'development', CORS_ORIGINS: 'https://a.com, https://b.com/' }, () => undefined).corsOrigins).toEqual(['http://localhost:3000', 'https://a.com', 'https://b.com']);
  });
});
