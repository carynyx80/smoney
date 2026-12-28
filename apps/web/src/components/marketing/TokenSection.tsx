'use client';

import Link from 'next/link';
import { useState } from 'react';
import { HOME_CHAIN, TIERS, fromMicro, FEE_SPLIT_BPS, TOKEN_LAUNCH } from '@okxmoney/shared';
import { CountUp } from '@/components/ui/CountUp';
import { Reveal } from '@/components/ui/Reveal';
import { TOKEN_ADDRESS, useBurnOverview, type BurnOverview } from './burnData';

const usd0 = (micro: bigint) => `$${Number(fromMicro(micro, 0)).toLocaleString('en-US')}`;

export function BurnBars({ daily, height = 96, label = '7-day burn in USD' }: { daily: BurnOverview['daily']; height?: number; label?: string }) {
  const max = Math.max(1, ...daily.map((d) => d.usd));
  const w = 100 / Math.max(1, daily.length);
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} role="img" aria-label={`${label}: ${daily.map((d) => `${d.date} $${Math.round(d.usd)}`).join(', ')}`}>
        <defs>
          <linearGradient id="burn-bar" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#8db596" />
            <stop offset="1" stopColor="#c8a26b" />
          </linearGradient>
        </defs>
        {daily.map((d, i) => {
          const h = Math.max(2, (d.usd / max) * (height - 4));
          return <rect key={d.date} x={i * w + w * 0.18} y={height - h} width={w * 0.64} height={h} rx={1.2} fill="url(#burn-bar)" opacity={i === daily.length - 1 ? 1 : 0.7} />;
        })}
      </svg>
      <figcaption className="mono mt-2 flex justify-between text-[10px] uppercase tracking-[0.08em] text-[var(--muted-2)]">
        {daily.map((d) => (
          <span key={d.date}>{new Date(d.date + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'narrow', timeZone: 'UTC' })}</span>
        ))}
      </figcaption>
    </figure>
  );
}

export function ContractAddress({ address = TOKEN_ADDRESS }: { address?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* noop */ }
  };
  return (
    <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] py-3 pl-4 pr-3 text-left">
      <div className="flex items-center justify-between gap-3">
        <span className="mono-label">$Okxmoney contract · {TOKEN_LAUNCH.chain}</span>
        <span className="flex shrink-0 gap-2">
          <a href={HOME_CHAIN.explorerAddress.replace('{address}', address)} target="_blank" rel="noopener noreferrer" className="btn btn-ghost !h-10 !px-3 !text-[13px]" aria-label="View the contract on the X Layer explorer">Explorer</a>
          <button type="button" onClick={copy} className="btn btn-ghost !h-10 !px-3 !text-[13px]" aria-label="Copy contract address">{copied ? 'Copied' : 'Copy'}</button>
        </span>
      </div>
      <p className="mono mt-2 break-all text-[13px] leading-[1.5] text-white">{address}</p>
      <p className="mt-2 text-[12px] leading-[1.5] text-[var(--muted-2)]">This is the only official address. Always check it before you buy.</p>
      <span className="sr-only" aria-live="polite">{copied ? 'Address copied' : ''}</span>
    </div>
  );
}

/** $Okxmoney token section (spec 4.9). */
export function TokenSection() {
  const data = useBurnOverview();
  const split = [
    { k: 'Buy back & burn $Okxmoney', v: FEE_SPLIT_BPS.BURN / 100, c: 'var(--accent-b)' },
    { k: 'Treasury: airdrops, marketing, running Okxmoney', v: FEE_SPLIT_BPS.OPS / 100, c: 'var(--accent-a)' },
  ];
  return (
    <section id="token" aria-labelledby="token-h" className="section-bg mk-section scroll-mt-24">
      <div className="container-x">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
          <div className="min-w-0">
            <Reveal><p className="mono-label mb-4">$Okxmoney</p></Reveal>
            <Reveal delay={0.06}><h2 id="token-h" className="mk-h2">10% of fees will buy back and burn $Okxmoney</h2></Reveal>
            <Reveal delay={0.12}>
              <p className="mk-lead mt-5">
                $Okxmoney is the community token. It is live on {TOKEN_LAUNCH.chain}. Once Okxmoney opens for real payments, 10% of every fee buys $Okxmoney and burns it. The other 90% goes to the Okxmoney treasury, which pays for airdrops, marketing and running Okxmoney. You never need the token to use the app.
              </p>
            </Reveal>
            <Reveal delay={0.18}>
              <div className="mt-8">
                <div className="flex h-3 overflow-hidden rounded-full" role="img" aria-label="Fee split: 10% buy back and burn, 90% treasury">
                  {split.map((s) => <span key={s.k} style={{ width: `${s.v}%`, background: s.c }} />)}
                </div>
                <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2">
                  {split.map((s) => (
                    <li key={s.k} className="flex items-center gap-2 text-[14px] text-[var(--muted)]">
                      <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: s.c }} />
                      <span className="mono text-white">{s.v}%</span> {s.k}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>
            <Reveal delay={0.22}>
              <div className="mt-8 rounded-2xl border border-[var(--line)] bg-[var(--surface-1)] p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="text-[15px] text-white">$Okxmoney is live</p>
                  <p className="mono text-[13px] text-[var(--accent-a)]">{TOKEN_LAUNCH.label} · {TOKEN_LAUNCH.chain}</p>
                </div>
              </div>
            </Reveal>
            <Reveal delay={0.24}>
              <div className="mt-4"><ContractAddress /></div>
            </Reveal>
          </div>

          <Reveal delay={0.1} className="min-w-0">
            <div className="two-corner-glow relative overflow-hidden rounded-[24px] border border-[var(--line)] p-5 sm:p-7">
              <div className="flex items-center justify-between gap-3">
                <span className="chip"><span className="status-dot" aria-hidden="true" />{!data ? 'Loading' : !data.live ? 'Not available right now' : data.burnsActive ? 'Live' : 'Burns start with real payments'}</span>
                <span className="mono text-[11px] uppercase tracking-[0.08em] text-[var(--muted-2)]">Burned on X Layer</span>
              </div>
              <dl className="mt-6 grid grid-cols-2 gap-4">
                <div className="min-w-0">
                  <dt className="mono-label">Total burned</dt>
                  <dd className="mt-1 truncate text-[clamp(22px,3vw,32px)] font-medium text-white">
                    {data ? <CountUp value={data.totalBurned} /> : <span className="skeleton inline-block h-8 w-32" />}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="mono-label">Holder rewards paid</dt>
                  <dd className="mt-1 truncate text-[clamp(22px,3vw,32px)] font-medium text-white">
                    {data ? <CountUp value={data.holderRewardsPaid} prefix="$" decimals={0} /> : <span className="skeleton inline-block h-8 w-28" />}
                  </dd>
                </div>
              </dl>
              <div className="mt-6 rounded-[14px] border border-[var(--line)] bg-black/30 p-4">
                <p className="mono-label mb-3">Last 7 days (USD)</p>
                {data ? <BurnBars daily={data.daily} /> : <div className="skeleton h-24" />}
              </div>
              <Link href="/burn" className="btn btn-primary mt-6 w-full">
                View burn tracker
                <svg className="arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              </Link>
            </div>
          </Reveal>
        </div>

        {/* staking tiers */}
        <Reveal delay={0.1}>
          <div className="mt-14 overflow-hidden rounded-[20px] border border-[var(--line)] bg-[var(--surface-1)]">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--line)] px-5 py-4 sm:px-6">
              <h3 className="text-[18px] font-semibold text-white">Staking tiers</h3>
              <p className="text-[13px] text-[var(--muted-2)]">Beta staking uses test balances. You cannot stake real $Okxmoney yet.</p>
            </div>
            <div className="overflow-x-auto" data-lenis-prevent>
              <table className="w-full min-w-[560px] text-left text-[14px]">
                <thead>
                  <tr className="mono text-[11px] uppercase tracking-[0.08em] text-[var(--muted-2)]">
                    <th scope="col" className="px-5 py-3 font-normal sm:px-6">Tier</th>
                    <th scope="col" className="px-3 py-3 font-normal">Stake</th>
                    <th scope="col" className="px-3 py-3 font-normal">Fee discount</th>
                    <th scope="col" className="px-3 py-3 font-normal">Monthly send</th>
                    <th scope="col" className="px-5 py-3 font-normal sm:px-6">Card / month</th>
                  </tr>
                </thead>
                <tbody>
                  {TIERS.map((t) => (
                    <tr key={t.id} className="border-t border-[var(--line)]">
                      <th scope="row" className="px-5 py-3.5 font-semibold text-white sm:px-6">{t.name}</th>
                      <td className="mono px-3 py-3.5 text-[var(--text-2)]">{t.minStake.toLocaleString('en-US')}</td>
                      <td className="mono px-3 py-3.5 text-[var(--text-2)]">{t.feeDiscountBps / 100}%</td>
                      <td className="mono px-3 py-3.5 text-[var(--text-2)]">{usd0(t.monthlySendLimit)}</td>
                      <td className="mono px-5 py-3.5 text-[var(--text-2)] sm:px-6">{usd0(t.monthlyCardLimit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
