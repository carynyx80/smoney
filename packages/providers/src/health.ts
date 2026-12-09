import type { BaseProvider, ProviderHealth } from './types';
import { NoProviderAvailableError, ProviderDisabledError } from './util';

const WINDOW = 50;
/** After this many consecutive failures a provider is "unhealthy" and routers try it last. */
export const UNHEALTHY_AFTER = 3;

interface Stats { outcomes: boolean[]; latencyMs: number; lastSuccessAt: Date | null; consecutiveFailures: number; disabled: boolean }

/** Tracks latency, rolling error rate, last success and an admin "disabled" switch per provider name. */
export class HealthTracker {
  private stats = new Map<string, Stats>();

  private get(name: string): Stats {
    let s = this.stats.get(name);
    if (!s) {
      s = { outcomes: [], latencyMs: 0, lastSuccessAt: null, consecutiveFailures: 0, disabled: false };
      this.stats.set(name, s);
    }
    return s;
  }

  register(name: string): void { this.get(name); }

  record(name: string, ok: boolean, latencyMs: number): void {
    const s = this.get(name);
    s.outcomes.push(ok);
    if (s.outcomes.length > WINDOW) s.outcomes.shift();
    s.latencyMs = s.latencyMs === 0 ? latencyMs : Math.round(s.latencyMs * 0.7 + latencyMs * 0.3);
    if (ok) {
      s.lastSuccessAt = new Date();
      s.consecutiveFailures = 0;
    } else s.consecutiveFailures += 1;
  }

  setDisabled(name: string, disabled: boolean): void { this.get(name).disabled = disabled; }
  isDisabled(name: string): boolean { return this.stats.get(name)?.disabled ?? false; }
  isHealthy(name: string): boolean {
    const s = this.stats.get(name);
    return !s || (!s.disabled && s.consecutiveFailures < UNHEALTHY_AFTER);
  }

  snapshot(name: string): ProviderHealth {
    const s = this.get(name);
    const errors = s.outcomes.filter((o) => !o).length;
    return {
      name,
      ok: !s.disabled && s.consecutiveFailures < UNHEALTHY_AFTER,
      latencyMs: s.latencyMs,
      errorRate: s.outcomes.length ? errors / s.outcomes.length : 0,
      lastSuccessAt: s.lastSuccessAt,
      disabled: s.disabled,
    };
  }

  all(): ProviderHealth[] { return [...this.stats.keys()].sort().map((n) => this.snapshot(n)); }
}

/**
 * Wrap a provider so every method call is timed and recorded, and calls fail fast when an admin
 * disabled it. `supports` stays callable (routers use it to filter). Non-function props pass through.
 */
export function instrument<T extends BaseProvider>(provider: T, tracker: HealthTracker): T {
  tracker.register(provider.name);
  return new Proxy(provider, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function' || prop === 'constructor') return value;
      return function (this: unknown, ...args: unknown[]) {
        if (prop !== 'supports' && tracker.isDisabled(target.name)) {
          const err = new ProviderDisabledError(target.name);
          // async methods reject (so `.catch()` works); sync ones throw
          if ((value as { constructor?: { name?: string } }).constructor?.name === 'AsyncFunction') return Promise.reject(err);
          throw err;
        }
        const start = Date.now();
        let result: unknown;
        try {
          result = (value as (...a: unknown[]) => unknown).apply(target, args);
        } catch (err) {
          tracker.record(target.name, false, Date.now() - start);
          throw err;
        }
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          return (result as Promise<unknown>).then(
            (v) => { tracker.record(target.name, true, Date.now() - start); return v; },
            (e) => {
              // An aborted call (lookup timeout) is not the provider's fault.
              if (!(e instanceof Error && e.name === 'AbortError')) tracker.record(target.name, false, Date.now() - start);
              throw e;
            },
          );
        }
        return result;
      };
    },
  });
}

/** Ordered list of providers with fallback: disabled ones are skipped, unhealthy ones go last. */
export class ProviderRouter<P extends BaseProvider> {
  constructor(protected readonly providers: P[], protected readonly tracker: HealthTracker, protected readonly kind: string) {
    for (const p of providers) tracker.register(p.name);
  }

  list(): P[] { return [...this.providers]; }
  /** Find by name; `"mock"` also matches the router's mock provider (e.g. `mock-onramp`). */
  get(name: string): P | undefined {
    return this.providers.find((p) => p.name === name) ?? (name === 'mock' ? this.providers.find((p) => p.mode === 'mock') : undefined);
  }

  protected order(candidates: P[]): P[] {
    const enabled = candidates.filter((p) => !this.tracker.isDisabled(p.name));
    return [...enabled.filter((p) => this.tracker.isHealthy(p.name)), ...enabled.filter((p) => !this.tracker.isHealthy(p.name))];
  }

  /** Try each candidate in order until one succeeds. Health is recorded by `instrument` (if wrapped) or here. */
  protected async run<T>(candidates: P[], fn: (p: P) => Promise<T>): Promise<T> {
    const ordered = this.order(candidates);
    if (!ordered.length) throw new NoProviderAvailableError(this.kind);
    const causes: unknown[] = [];
    for (const p of ordered) {
      try {
        return await fn(p);
      } catch (err) {
        causes.push(err);
      }
    }
    throw new NoProviderAvailableError(this.kind, causes);
  }

  protected byName(name: string): P {
    const p = this.get(name);
    if (!p) throw new NoProviderAvailableError(`${this.kind} "${name}"`);
    return p;
  }

  health(): ProviderHealth[] { return this.providers.map((p) => this.tracker.snapshot(p.name)); }
}
