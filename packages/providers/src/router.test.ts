import { TOKEN_LAUNCH } from '@okxmoney/shared';
import { describe, expect, it } from 'vitest';
import { HealthTracker, instrument, UNHEALTHY_AFTER } from './health';
import { MockOnRamp } from './onramp/mock';
import { OnRampRouter } from './onramp/router';
import { MockOffRamp } from './offramp/mock';
import { OffRampRouter } from './offramp/router';
import type { OffRampProvider, OnRampProvider } from './types';
import { NoProviderAvailableError, ProviderDisabledError } from './util';
import { createProviders } from './index';

/** Rename a provider instance (readonly is compile-time only). */
function named<T extends object>(p: T, name: string): T {
  Object.defineProperty(p, 'name', { value: name, enumerable: true });
  return p;
}
class FailingOnRamp extends MockOnRamp {
  calls = 0;
  constructor(name: string) {
    super();
    named(this, name);
    this.getQuote = async () => { this.calls += 1; throw new Error(`${name} is down`); };
  }
}
const NamedOnRamp = function (name: string) { return named(new MockOnRamp(), name); } as unknown as new (name: string) => MockOnRamp;

function onrampRouter(list: OnRampProvider[]) {
  const tracker = new HealthTracker();
  return { tracker, router: new OnRampRouter(list.map((p) => instrument(p, tracker)), tracker) };
}

describe('OnRampRouter', () => {
  it('falls back to the second provider when the first throws, and records health', async () => {
    const bad = new FailingOnRamp('alpha');
    const { router, tracker } = onrampRouter([bad, new NamedOnRamp('beta')]);
    const q = await router.getQuote(50_000_000n, 'USD', 'card', 'US');
    expect(q.provider).toBe('beta');
    expect(bad.calls).toBe(1);
    expect(tracker.snapshot('alpha').errorRate).toBe(1);
    expect(tracker.snapshot('beta').lastSuccessAt).toBeInstanceOf(Date);
  });

  it('skips a disabled provider in pick() and getQuote()', async () => {
    const { router, tracker } = onrampRouter([new NamedOnRamp('alpha'), new NamedOnRamp('beta')]);
    expect(router.pick('US', 'card').name).toBe('alpha');
    tracker.setDisabled('alpha', true);
    expect(router.pick('US', 'card').name).toBe('beta');
    expect((await router.getQuote(10_000_000n, 'USD', 'apple_pay', 'US')).provider).toBe('beta');
    expect(tracker.snapshot('alpha').disabled).toBe(true);
    expect(tracker.snapshot('alpha').ok).toBe(false);
  });

  it('calling a disabled provider directly throws ProviderDisabledError', async () => {
    const { router, tracker } = onrampRouter([new NamedOnRamp('alpha')]);
    tracker.setDisabled('alpha', true);
    await expect(router.get('alpha')!.getQuote(1_000_000n, 'USD', 'card', 'US')).rejects.toBeInstanceOf(ProviderDisabledError);
  });

  it('moves an unhealthy provider to the back after consecutive failures', async () => {
    const bad = new FailingOnRamp('alpha');
    const { router } = onrampRouter([bad, new NamedOnRamp('beta')]);
    for (let i = 0; i < UNHEALTHY_AFTER; i++) await router.getQuote(1_000_000n, 'USD', 'card', 'US');
    expect(router.pick('US', 'card').name).toBe('beta');
  });

  it('throws NoProviderAvailableError when every provider fails or is disabled', async () => {
    const { router, tracker } = onrampRouter([new FailingOnRamp('alpha'), new NamedOnRamp('beta')]);
    tracker.setDisabled('beta', true);
    await expect(router.getQuote(1_000_000n, 'USD', 'card', 'US')).rejects.toBeInstanceOf(NoProviderAvailableError);
    tracker.setDisabled('alpha', true);
    expect(() => router.pick('US', 'card')).toThrow(NoProviderAvailableError);
  });

  it('routes createSession by quote.provider and "mock" aliases the mock provider', async () => {
    const { router } = onrampRouter([new MockOnRamp()]);
    const q = await router.getQuote(25_000_000n, 'USD', 'google_pay', 'GB');
    const s = await router.createSession('user_1', q);
    expect(s.providerOrderId).toMatch(/^mock_order_/);
    expect(await router.getStatus('mock', s.providerOrderId)).toBe('completed');
  });
});

describe('OffRampRouter', () => {
  const NamedOffRamp = function (name: string) { return named(new MockOffRamp(), name); } as unknown as new (name: string) => MockOffRamp;
  const FailingOffRamp = function () {
    const p = named(new MockOffRamp(), 'offA');
    p.getQuote = async () => { throw new Error('offA down'); };
    return p;
  } as unknown as new () => MockOffRamp;
  function offRouter(list: OffRampProvider[]) {
    const tracker = new HealthTracker();
    return { tracker, router: new OffRampRouter(list.map((p) => instrument(p, tracker)), tracker) };
  }

  it('falls back by country when the first provider throws', async () => {
    const { router } = offRouter([new FailingOffRamp(), new NamedOffRamp('offB')]);
    const q = await router.getQuote(100_000_000n, 'NG', 'NGN');
    expect(q.provider).toBe('offB');
    expect(q.receiveCurrency).toBe('NGN');
    expect(q.feeUsdc).toBe(1_000_000n);
  });

  it('skips disabled providers and reports no provider for uncovered countries', async () => {
    const { router, tracker } = offRouter([new NamedOffRamp('offA'), new NamedOffRamp('offB')]);
    tracker.setDisabled('offA', true);
    expect(router.pick('KE').name).toBe('offB');
    expect(router.isAvailable('JP')).toBe(false);
    expect(() => router.pick('JP')).toThrow(NoProviderAvailableError);
  });

  it('lists merged countries including the EU set', async () => {
    const { router } = offRouter([new MockOffRamp()]);
    const codes = (await router.listCountries()).map((c) => c.code);
    for (const c of ['NG', 'GH', 'KE', 'ZA', 'US', 'GB', 'DE', 'FR', 'ES', 'MX', 'BR', 'IN', 'PH']) expect(codes).toContain(c);
    const banks = await router.listBanks('GH');
    expect(banks.some((b) => b.type === 'mobile_money')).toBe(true);
  });
});

describe('createProviders', () => {
  it('forces mocks in paper mode and exposes health + setDisabled', async () => {
    const p = createProviders({ PAPER_MODE: true, ONRAMP_PROVIDER: 'stripe', OFFRAMP_PROVIDER: 'bridge', CARD_ISSUER: 'stablecard', KYC_PROVIDER: 'sumsub', OTP_PROVIDER: 'twilio' });
    expect(p.onramp.list().map((x) => x.mode)).toEqual(['mock']);
    expect(p.offramp.list().map((x) => x.mode)).toEqual(['mock']);
    expect(p.card.mode).toBe('mock');
    expect(p.kyc.mode).toBe('mock');
    expect(p.resolvers.map((r) => r.platform)).toEqual(['x', 'tiktok', 'instagram', 'telegram', 'youtube', 'facebook', 'github']);
    expect(Object.keys(p.chains).sort()).toEqual(['xlayer']);
    expect(Object.keys(p.oauth).sort()).toEqual(['facebook', 'github', 'instagram', 'telegram', 'tiktok', 'x', 'youtube']);
    expect(p.token.address).toBe(TOKEN_LAUNCH.address);
    expect(await p.token.circulatingSupply()).toBe(1_000_000_000n);
    p.setDisabled('mock-kyc', true);
    expect(p.health().find((h) => h.name === 'mock-kyc')?.disabled).toBe(true);
    await expect(p.kyc.startCase('u1')).rejects.toBeInstanceOf(ProviderDisabledError);
  });

  it('selects real adapters outside paper mode and never falls back to a mock', async () => {
    const p = createProviders({ PAPER_MODE: false, ONRAMP_PROVIDER: 'stripe', OFFRAMP_PROVIDER: 'yellowcard', CARD_ISSUER: 'stablecard', KYC_PROVIDER: 'persona', OTP_PROVIDER: 'twilio', STRIPE_SECRET_KEY: 'sk_x', YELLOWCARD_API_KEY: 'yc_x' });
    expect(p.onramp.list()[0]!.name).toBe('stripe');
    expect(p.offramp.list()[0]!.name).toBe('yellowcard');
    expect(p.card.name).toBe('stablecard');
    expect(p.card.network).toBe('mastercard');
    await expect(p.kyc.startCase('u1')).rejects.toThrow(/not configured/);
  });

  it('mainnet with no keys: nothing is mocked, everything is off', async () => {
    const p = createProviders({ PAPER_MODE: false, ONRAMP_PROVIDER: '', OFFRAMP_PROVIDER: '', CARD_ISSUER: '', KYC_PROVIDER: '', OTP_PROVIDER: '' });
    expect(p.onramp.list()).toHaveLength(0);
    expect(p.offramp.list()).toHaveLength(0);
    // Money and identity paths are never mocked on mainnet (email/push notifications may be log-only).
    for (const h of p.health().filter((x) => !/email|push|social/.test(x.name))) expect(h.name).not.toMatch(/mock/);
    expect(p.card.name).toBe('card-disabled');
    await expect(p.card.createCardholder('u1', {} as never)).rejects.toMatchObject({ code: 'feature_unavailable' });
    await expect(p.kyc.startCase('u1')).rejects.toMatchObject({ code: 'feature_unavailable' });
    expect(p.features).toMatchObject({ deposits: false, withdrawals: false, onramp: false, cashout: false, card: false, kyc: false, phone: false, buyback: false, signIn: [], demoLogin: false });
  });
});
