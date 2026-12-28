/**
 * Thin, defensive access to provider routers so rails code depends on one place.
 * Router shapes come from @okxmoney/providers (`pick`, `listCountries`, `health`).
 */
import type { ChainWatcher, OffRampProvider, OnRampMethod, OnRampProvider } from '@okxmoney/providers';
import type { NetworkId } from '@okxmoney/shared';
import { providers } from '../../lib/providers';
import { AppError } from '../../lib/errors';

type AnyRouter = Record<string, unknown>;

function listFrom(router: unknown): { name: string }[] {
  const r = router as AnyRouter;
  for (const k of ['providers', 'all', 'list', 'adapters']) {
    const v = r[k];
    if (Array.isArray(v)) return v as { name: string }[];
    if (typeof v === 'function') {
      try { const out = (v as () => unknown).call(r); if (Array.isArray(out)) return out as { name: string }[]; } catch { /* ignore */ }
    }
  }
  return [];
}

function byName<T extends { name: string }>(router: unknown, name: string): T | null {
  const r = router as AnyRouter;
  for (const k of ['get', 'byName', 'find']) {
    const fn = r[k];
    if (typeof fn === 'function') {
      try { const p = (fn as (n: string) => unknown).call(r, name); if (p) return p as T; } catch { /* ignore */ }
    }
  }
  return (listFrom(router).find((p) => p.name === name) as T | undefined) ?? null;
}

function wrapPickError(err: unknown, what: string): never {
  if (err instanceof AppError) throw err;
  const msg = err instanceof Error ? err.message : String(err);
  throw new AppError(503, 'provider_unavailable', `${what} is not available right now. ${msg}`.trim());
}

export function pickOnRamp(country: string, method: OnRampMethod): OnRampProvider {
  try {
    const p = (providers.onramp as unknown as { pick(c: string, m: OnRampMethod): OnRampProvider }).pick(country, method);
    if (!p) throw new Error('no provider');
    return p;
  } catch (err) { return wrapPickError(err, 'Adding money with this method'); }
}

export function onRampByName(name: string): OnRampProvider | null {
  return byName<OnRampProvider>(providers.onramp, name);
}

export function pickOffRamp(country: string): OffRampProvider {
  try {
    const p = (providers.offramp as unknown as { pick(c: string): OffRampProvider }).pick(country);
    if (!p) throw new Error('no provider');
    return p;
  } catch (err) { return wrapPickError(err, 'Cash-out to this country'); }
}

export function tryPickOffRamp(country: string): OffRampProvider | null {
  try { return (providers.offramp as unknown as { pick(c: string): OffRampProvider }).pick(country) ?? null; } catch { return null; }
}

/** Provider for an existing payout: same name if still registered, else the router's pick for the country. */
export function offRampFor(name: string, country: string): OffRampProvider {
  return byName<OffRampProvider>(providers.offramp, name) ?? pickOffRamp(country);
}

export function watcher(network: string): ChainWatcher | null {
  return (providers.chains as Record<string, ChainWatcher>)[network as NetworkId] ?? null;
}

export function healthByName(): Map<string, { ok: boolean; disabled: boolean }> {
  const m = new Map<string, { ok: boolean; disabled: boolean }>();
  try { for (const h of providers.health()) m.set(h.name, { ok: h.ok, disabled: h.disabled }); } catch { /* ignore */ }
  return m;
}
