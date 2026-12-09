import { ProviderRouter, type HealthTracker } from '../health';
import type { OnRampEvent, OnRampMethod, OnRampProvider, OnRampQuote, OnRampSession } from '../types';
import { NoProviderAvailableError } from '../util';

/**
 * Picks an on-ramp by country + method. Order = configured preference; disabled providers are
 * skipped, unhealthy ones (3+ consecutive failures) are tried last. `getQuote` falls back to the
 * next provider when one throws. Follow-up calls are routed by `quote.provider` / provider name.
 */
export class OnRampRouter extends ProviderRouter<OnRampProvider> {
  constructor(providers: OnRampProvider[], tracker: HealthTracker) {
    super(providers, tracker, 'on-ramp');
  }

  candidates(country: string, method: OnRampMethod): OnRampProvider[] {
    return this.order(this.providers.filter((p) => p.supports(country, method)));
  }

  /** Best provider for this country/method right now. Throws NoProviderAvailableError if none. */
  pick(country: string, method: OnRampMethod): OnRampProvider {
    const p = this.candidates(country, method)[0];
    if (!p) throw new NoProviderAvailableError(`on-ramp for ${country}/${method}`);
    return p;
  }

  /** Methods with at least one enabled provider for the country (drives the UI). */
  availableMethods(country: string): OnRampMethod[] {
    return (['apple_pay', 'google_pay', 'card', 'bank_transfer'] as OnRampMethod[]).filter((m) => this.candidates(country, m).length > 0);
  }

  getQuote(amountUsdc: bigint, currency: string, method: OnRampMethod, country: string): Promise<OnRampQuote> {
    return this.run(this.providers.filter((p) => p.supports(country, method)), (p) => p.getQuote(amountUsdc, currency, method, country));
  }

  createSession(userId: string, quote: OnRampQuote): Promise<OnRampSession> {
    return this.byName(quote.provider).createSession(userId, quote);
  }

  handleWebhook(provider: string, rawBody: string, headers: Record<string, string | undefined>): Promise<OnRampEvent[]> {
    return this.byName(provider).handleWebhook(rawBody, headers);
  }

  getStatus(provider: string, providerOrderId: string): Promise<OnRampEvent['status']> {
    return this.byName(provider).getStatus(providerOrderId);
  }
}
