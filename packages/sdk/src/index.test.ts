import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Okxmoney, OkxmoneyError, OkxmoneySignatureError } from './index';

const secret = 'whsec_test_123';
const body = JSON.stringify({ id: 'evt_1', type: 'payment.created', created_at: '2026-01-01T00:00:00Z', data: { id: 'pay_1' } });
const sign = (t: number, b = body, s = secret) => `t=${t},v1=${createHmac('sha256', s).update(`${t}.${b}`).digest('hex')}`;
const now = () => Math.floor(Date.now() / 1000);

describe('Okxmoney.webhooks.verify', () => {
  it('accepts a good signature', () => {
    expect(Okxmoney.webhooks.verify(secret, sign(now()), body)).toBe(true);
    expect(Okxmoney.webhooks.verify(secret, sign(now()), Buffer.from(body))).toBe(true);
    expect(Okxmoney.webhooks.constructEvent(secret, sign(now()), body).type).toBe('payment.created');
    expect(Okxmoney.webhooks.verify(secret, Okxmoney.webhooks.sign(secret, body), body)).toBe(true);
  });

  it('rejects a bad signature, wrong secret, tampered body or missing header', () => {
    expect(() => Okxmoney.webhooks.verify(secret, `t=${now()},v1=${'0'.repeat(64)}`, body)).toThrow(OkxmoneySignatureError);
    expect(() => Okxmoney.webhooks.verify(secret, sign(now(), body, 'other'), body)).toThrow(/mismatch/);
    expect(() => Okxmoney.webhooks.verify(secret, sign(now()), body + ' ')).toThrow(/mismatch/);
    expect(() => Okxmoney.webhooks.verify(secret, undefined, body)).toThrow(/Missing/);
    expect(() => Okxmoney.webhooks.verify(secret, 'garbage', body)).toThrow(/Malformed/);
  });

  it('rejects signatures older than the tolerance (default 300s)', () => {
    expect(() => Okxmoney.webhooks.verify(secret, sign(now() - 301), body)).toThrow(/tolerance/);
    expect(Okxmoney.webhooks.verify(secret, sign(now() - 200), body)).toBe(true);
    expect(() => Okxmoney.webhooks.verify(secret, sign(now() - 200), body, 100)).toThrow(/tolerance/);
  });
});

describe('Okxmoney client', () => {
  it('sends auth + Idempotency-Key and maps errors to OkxmoneyError', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/balance')) return new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'Bad key' } }), { status: 401 });
      return new Response(JSON.stringify({ id: 'pay_1', status: 'pending_claim' }), { status: 200 });
    }) as unknown as typeof fetch;
    const s = new Okxmoney('sm_test_abc', { baseUrl: 'http://localhost:4000/v1/', fetch: fakeFetch });
    const p = await s.payments.create({ to: { platform: 'tiktok', handle: 'maria.lopez' }, amount: '25.00', idempotencyKey: 'key-1' });
    expect(p.status).toBe('pending_claim');
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(calls[0]!.url).toBe('http://localhost:4000/v1/payments');
    expect(h.authorization).toBe('Bearer sm_test_abc');
    expect(h['idempotency-key']).toBe('key-1');
    expect(JSON.parse(calls[0]!.init.body as string)).toMatchObject({ amount: '25.00', currency: 'USDC' });
    await expect(s.balance()).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    await expect(s.balance()).rejects.toBeInstanceOf(OkxmoneyError);
    expect(s.isSandbox).toBe(true);
  });
});
