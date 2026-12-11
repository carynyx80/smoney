'use client';

import { useEffect, useState } from 'react';

export interface BurnItem { id: string; tokensBurned: number; usdSpent: number; price: number; burnTxHash: string; chain: string; createdAt: string }
export interface BurnOverview {
  live: boolean;
  tokenAddress: string | null;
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

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
/** Fake Solana transaction signature (88 base58 chars) for demo rows. */
function hash(seed: number) {
  let h = seed * 2654435761;
  let out = '';
  for (let i = 0; i < 88; i++) { h = (h * 1103515245 + 12345) >>> 0; out += B58[h % 58]; }
  return out;
}

/** Deterministic demo data used when the API is unreachable (paper mode preview). */
export function demoBurnOverview(): BurnOverview {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const pattern = [412, 538, 466, 702, 615, 840, 760];
  const daily = pattern.map((usdV, i) => {
    const d = new Date(today.getTime() - (6 - i) * 86_400_000);
    return { date: d.toISOString().slice(0, 10), usd: usdV, burned: Math.round(usdV / 0.0213) };
  });
  const burns: BurnItem[] = Array.from({ length: 8 }, (_, i) => {
    const usdSpent = [128.4, 102.15, 141.9, 117.33, 109.8, 133.05, 121.6, 100.4][i]!;
    const price = 0.0213 - i * 0.00011;
    return {
      id: `demo-${i}`,
      usdSpent,
      price,
      tokensBurned: Math.round(usdSpent / price),
      burnTxHash: hash(i + 7),
      chain: 'solana',
      createdAt: new Date(Date.now() - (i * 3 + 1) * 3_600_000).toISOString(),
    };
  });
  return {
    live: false,
    tokenAddress: null,
    totalBurned: 4_812_450,
    totalUsdSpent: 98_420.55,
    holderRewardsPaid: 73_815.4,
    circulatingSupply: 995_187_550,
    daily,
    burns,
  };
}

export function normaliseBurn(raw: any): BurnOverview {
  const demo = demoBurnOverview();
  const burns: BurnItem[] = Array.isArray(raw?.burns)
    ? raw.burns.map((b: any, i: number) => ({
        id: String(b.id ?? i),
        tokensBurned: num(b.tokensBurned),
        usdSpent: usd(b.usdSpent),
        price: num(b.price),
        burnTxHash: String(b.burnTxHash ?? b.txHash ?? ''),
        chain: String(b.chain ?? 'solana'),
        createdAt: String(b.createdAt ?? new Date().toISOString()),
      }))
    : [];
  const daily = Array.isArray(raw?.daily) && raw.daily.length
    ? raw.daily.map((d: any) => ({ date: String(d.date), burned: num(d.burned), usd: usd(d.usd) })).slice(-7)
    : demo.daily.map((d) => ({ ...d, burned: 0, usd: 0 }));
  return {
    live: true,
    tokenAddress: raw?.tokenAddress ? String(raw.tokenAddress) : null,
    totalBurned: num(raw?.totalBurned),
    totalUsdSpent: usd(raw?.totalUsdSpent),
    holderRewardsPaid: usd(raw?.holderRewardsPaid),
    circulatingSupply: num(raw?.circulatingSupply),
    daily,
    burns,
  };
}

/** Fetch the public burn overview; falls back to demo numbers when the API is unreachable. */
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
        if (alive) setData((prev) => (prev && prev.live ? prev : demoBurnOverview()));
      }
    };
    void load();
    const id = pollMs ? setInterval(load, pollMs) : undefined;
    return () => { alive = false; if (id) clearInterval(id); };
  }, [pollMs]);
  return data;
}

export const TOKEN_ADDRESS = process.env.NEXT_PUBLIC_SMONEY_TOKEN_ADDRESS ?? '';
