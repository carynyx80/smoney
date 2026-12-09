import { ProviderRouter, type HealthTracker } from '../health';
import type { Bank, Beneficiary, Country, OffRampProvider, OffRampQuote, PayoutEvent, RequiredField } from '../types';
import { NoProviderAvailableError } from '../util';

/** Optional static coverage an off-ramp adapter may expose so routing can be synchronous. */
export type OffRampWithCoverage = OffRampProvider & { countryCodes?: readonly string[] };

/**
 * Picks a cash-out partner by country. Coverage comes from the adapter's static `countryCodes`
 * (all bundled adapters have one) or, failing that, from a cached `listCountries()` result
 * (call `warmCoverage()` once at boot). Disabled providers are skipped; unhealthy ones go last;
 * `getQuote`/`listBanks`/`getRequiredFields` fall back to the next provider covering the country.
 * Payout follow-ups are routed by `quote.provider` / provider name.
 */
export class OffRampRouter extends ProviderRouter<OffRampWithCoverage> {
  private coverage = new Map<string, Set<string>>();

  constructor(providers: OffRampWithCoverage[], tracker: HealthTracker) {
    super(providers, tracker, 'cash-out');
    for (const p of providers) if (p.countryCodes) this.coverage.set(p.name, new Set(p.countryCodes.map((c) => c.toUpperCase())));
  }

  /** Load coverage for adapters without static `countryCodes`. */
  async warmCoverage(): Promise<void> {
    for (const p of this.providers) {
      if (this.coverage.has(p.name)) continue;
      try {
        this.coverage.set(p.name, new Set((await p.listCountries()).map((c) => c.code.toUpperCase())));
      } catch {
        /* retry next time */
      }
    }
  }

  covers(p: OffRampProvider, country: string): boolean {
    return this.coverage.get(p.name)?.has(country.toUpperCase()) ?? false;
  }

  /** Providers covering the country, in preference order (disabled removed, unhealthy last). */
  candidates(country: string): OffRampProvider[] {
    return this.order(this.providers.filter((p) => this.covers(p, country)));
  }

  pick(country: string): OffRampProvider {
    const p = this.candidates(country)[0];
    if (!p) throw new NoProviderAvailableError(`cash-out for ${country}`);
    return p;
  }

  /** True when an enabled provider serves the country (else the UI shows "Coming soon"). */
  isAvailable(country: string): boolean {
    return this.candidates(country).length > 0;
  }

  /** Union of countries served by enabled providers (first provider wins on duplicates). */
  async listCountries(): Promise<Country[]> {
    const seen = new Map<string, Country>();
    for (const p of this.order(this.providers)) {
      try {
        for (const c of await p.listCountries()) if (!seen.has(c.code)) seen.set(c.code, c);
      } catch {
        /* provider down: its countries show as "Coming soon" */
      }
    }
    return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  listBanks(country: string): Promise<Bank[]> {
    return this.run(this.candidates(country), (p) => p.listBanks(country));
  }
  getRequiredFields(country: string): Promise<RequiredField[]> {
    return this.run(this.candidates(country), (p) => p.getRequiredFields(country));
  }
  getQuote(amountUsdc: bigint, country: string, currency: string): Promise<OffRampQuote> {
    return this.run(this.candidates(country), (p) => p.getQuote(amountUsdc, country, currency));
  }
  createPayout(quote: OffRampQuote, beneficiary: Beneficiary): Promise<{ providerPayoutId: string; status: PayoutEvent['status'] }> {
    return this.byName(quote.provider).createPayout(quote, beneficiary);
  }
  handleWebhook(provider: string, rawBody: string, headers: Record<string, string | undefined>): Promise<PayoutEvent[]> {
    return this.byName(provider).handleWebhook(rawBody, headers);
  }
  getStatus(provider: string, providerPayoutId: string): Promise<PayoutEvent['status']> {
    return this.byName(provider).getStatus(providerPayoutId);
  }
}
