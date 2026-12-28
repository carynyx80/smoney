import { compactNumber, formatUsd, toMicro } from '@okxmoney/shared';

/** Parse any API amount ("1,234.50", "−4.80", "+250.00", 12.5, 25000000n micro) into micro-USDC bigint. */
export function parseAmount(v: string | number | bigint | null | undefined, isMicro = false): bigint {
  if (v === null || v === undefined || v === '') return 0n;
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number') {
    if (isMicro) return BigInt(Math.round(v));
    const neg = v < 0;
    const m = toMicro(Math.abs(v).toFixed(6));
    return neg ? -m : m;
  }
  const s = String(v).trim().replace(/[,$\s]/g, '').replace(/−/g, '-');
  const neg = s.startsWith('-');
  const body = s.replace(/^[+-]/, '');
  if (isMicro && /^\d+$/.test(body)) return neg ? -BigInt(body) : BigInt(body);
  try {
    const norm = /^\d+(\.\d+)?$/.test(body) ? (body.includes('.') ? body.slice(0, body.indexOf('.') + 7) : body) : '0';
    const m = toMicro(norm);
    return neg ? -m : m;
  } catch {
    return 0n;
  }
}

/** "$1,234.56" from any amount representation. */
export function usd(v: string | number | bigint | null | undefined): string {
  return formatUsd(parseAmount(v));
}

/** Signed display "+$250.00" / "−$4.80" (true minus sign). */
export function signedUsd(v: string | number | bigint | null | undefined): string {
  const m = parseAmount(v);
  if (m === 0n) return '$0.00';
  const s = formatUsd(m < 0n ? -m : m);
  return `${m < 0n ? '−' : '+'}${s}`;
}

export function amountNumber(v: string | number | bigint | null | undefined): number {
  return Number(parseAmount(v)) / 1e6;
}

/** "25.00" string for API bodies from a user-typed value. Returns null when invalid. */
export function toAmountString(input: string): string | null {
  const s = input.trim().replace(/[,$\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const [w, f = ''] = s.split('.');
  return `${BigInt(w!).toString()}.${(f + '00').slice(0, 2)}`;
}

export function compact(n: number | null | undefined): string {
  if (n === null || n === undefined) return '';
  return compactNumber(n);
}

export function relTime(iso: string | number | Date | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const diff = (Date.now() - d.getTime()) / 1000;
  if (Number.isNaN(diff)) return '';
  if (diff < 0) {
    const f = -diff;
    if (f < 60) return 'in a moment';
    if (f < 3600) return `in ${Math.round(f / 60)} min`;
    if (f < 86400) return `in ${Math.round(f / 3600)} h`;
    return `in ${Math.round(f / 86400)} days`;
  }
  if (diff < 45) return 'just now';
  if (diff < 3600) return `${Math.round(diff / 60)} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  if (diff < 86400 * 7) return `${Math.round(diff / 86400)} d ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

export function dateTime(iso: string | number | Date | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function mmss(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Group a PAN into blocks of 4. */
export function groupPan(pan: string): string {
  return pan.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
}

export function shortAddr(a: string, n = 6): string {
  if (!a || a.length <= n * 2 + 3) return a;
  return `${a.slice(0, n)}…${a.slice(-n)}`;
}

/** Accept arrays or {items|data|results|<key>} envelopes. */
export function asList<T = any>(data: unknown, key?: string): T[] {
  if (Array.isArray(data)) return data as T[];
  if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>;
    for (const k of [key, 'items', 'data', 'results'].filter(Boolean) as string[]) {
      if (Array.isArray(o[k])) return o[k] as T[];
    }
  }
  return [];
}

export function errMessage(e: unknown): string {
  if (!e) return '';
  if (e instanceof Error) return e.message || 'Something went wrong';
  return String(e);
}

export function origin(): string {
  if (typeof window !== 'undefined') return window.location.origin;
  return process.env.NEXT_PUBLIC_WEB_URL ?? 'https://www.okxmoney.ink';
}
