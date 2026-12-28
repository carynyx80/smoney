'use client';

import { useEffect, useState } from 'react';
import { TOKEN_LAUNCH } from '@okxmoney/shared';

export interface BurnItem { id: string; tokensBurned: number; usdSpent: number; price: number; burnTxHash: string; chain: string; createdAt: string }
export interface BurnOverview {
  live: boolean;
  tokenAddress: string | null;
  /** False while the app runs on test money: no real fees, so no real burns. */
  burnsActive: boolean;
  totalBurned: number;
  totalUsdSpent: number;
  holderRewardsPaid: number;
  circulatingSupply: number;
  daily: { date: string; burned: number; usd: number }[];
  burns: BurnItem[];
}

const num = (v: unknown, micro = false): number => {
  if (v === null || v === undefined) return 0;
  const n = typeof v === 'number' ? v : Number(String(v));
  if (!Number.isFinite(n)) return 0;
  return micro ? n / 1e6 : n;
};

/** Values may arrive as decimal strings ("123.45") or micro-unit integers; normalise heuristically. */
const usd = (v: unknown) => {
  if (typeof v === 'string' && v.includes('.')) return num(v);
  const n = num(v);
  return n > 1e9 ? n / 1e6 : n;
};

/** Shown when the API is unreachable: all zeros, never invented numbers, because $Okxmoney is a real token. */
export function emptyBurnOverview(): BurnOverview {
  const daily = Array.from({ length: 7 }, (_, i) => ({ date: new Date(Date.now() - (6 - i) * 86_400_000).toISOString().slice(0, 10), burned: 0, usd: 0 }));
  return { live: false, tokenAddress: null, burnsActive: false, totalBurned: 0, totalUsdSpent: 0, holderRewardsPaid: 0, circulatingSupply: 0, daily, burns: [] };
}

export function normaliseBurn(raw: any): BurnOverview {
  const empty = emptyBurnOverview();
  const burns: BurnItem[] = Array.isArray(raw?.burns)
    ? raw.burns.map((b: any, i: number) => ({
        id: String(b.id ?? i),
        tokensBurned: num(b.tokensBurned),
        usdSpent: usd(b.usdSpent),
        price: num(b.price),
        burnTxHash: String(b.burnTxHash ?? b.txHash ?? ''),
        chain: String(b.chain ?? 'xlayer'),
        createdAt: String(b.createdAt ?? new Date().toISOString()),
      }))
    : [];
  const daily = Array.isArray(raw?.daily) && raw.daily.length
    ? raw.daily.map((d: any) => ({ date: String(d.date), burned: num(d.burned), usd: usd(d.usd) })).slice(-7)
    : empty.daily;
  return {
    live: true,
    tokenAddress: raw?.tokenAddress ? String(raw.tokenAddress) : null,
    burnsActive: raw?.burnsActive === true,
    totalBurned: num(raw?.totalBurned),
    totalUsdSpent: usd(raw?.totalUsdSpent),
    holderRewardsPaid: usd(raw?.holderRewardsPaid),
    circulatingSupply: num(raw?.circulatingSupply),
    daily,
    burns,
  };
}

/** Fetch the public burn overview; falls back to zeros when the API is unreachable. */
export function useBurnOverview(pollMs = 0) {
  const [data, setData] = useState<BurnOverview | null>(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const ctrl = new AbortController();
        const to = setTimeout(() => ctrl.abort(), 5000);
        const r = await fetch('/sm-api/v1/burn', { credentials: 'include', signal: ctrl.signal });
        clearTimeout(to);
        if (!r.ok) throw new Error(String(r.status));
        const json = await r.json();
        if (alive) setData(normaliseBurn(json));
      } catch {
        if (alive) setData((prev) => (prev && prev.live ? prev : emptyBurnOverview()));
      }
    };
    void load();
    const id = pollMs ? setInterval(load, pollMs) : undefined;
    return () => { alive = false; if (id) clearInterval(id); };
  }, [pollMs]);
  return data;
}

export const TOKEN_ADDRESS = process.env.NEXT_PUBLIC_OKXMONEY_TOKEN_ADDRESS || TOKEN_LAUNCH.address;
