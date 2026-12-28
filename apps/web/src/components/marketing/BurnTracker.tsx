'use client';

import { HOME_CHAIN, txUrl, type NetworkId } from '@okxmoney/shared';
import { CountUp } from '@/components/ui/CountUp';
import { Reveal } from '@/components/ui/Reveal';
import { BurnBars, ContractAddress } from './TokenSection';
import { useBurnOverview } from './burnData';

function ago(iso: string) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function explorer(chain: string, hash: string) {
  try { return txUrl((chain || HOME_CHAIN.id) as NetworkId, hash); } catch { return txUrl(HOME_CHAIN.id, hash); }
}

/** Public burn tracker (spec 12). Polls /sm-api/v1/burn every 15s; demo data when offline. */
export function BurnTracker() {
  const data = useBurnOverview(15_000);
  const today = data?.daily[data.daily.length - 1];
  const stats = data
    ? [
        { k: 'Total burned', node: <CountUp value={data.totalBurned} suffix=" OMY" /> },
        { k: 'Total USD spent', node: <CountUp value={data.totalUsdSpent} prefix="$" decimals={2} /> },
        { k: 'Holder rewards paid', node: <CountUp value={data.holderRewardsPaid} prefix="$" decimals={2} /> },
        { k: 'Circulating supply', node: <CountUp value={data.circulatingSupply} /> },
      ]
    : [];
  return (
    <div className="container-x pb-24 pt-[130px] sm:pt-[150px]">
      <Reveal>
        <span className="chip"><span className="status-dot" aria-hidden="true" />{data ? (!data.live ? 'Demo data: API offline' : data.tokenAddress ? 'Live' : `Not live yet: $OMY has not launched`) : 'Loading'}</span>
      </Reveal>
      <Reveal delay={0.06}>
        <h1 className="mt-5 font-semibold text-white" style={{ fontSize: 'clamp(38px, 6vw, 64px)', lineHeight: 1.04, letterSpacing: '-0.02em' }}>
          $OMY <span className="grad-text">burn</span> tracker
        </h1>
      </Reveal>
      <Reveal delay={0.12}>
        <p className="mk-lead mt-5">
          10% of every Okxmoney fee buys $OMY on {HOME_CHAIN.name} and burns it for good. Every burn is public and links to the {HOME_CHAIN.name} explorer.
        </p>
      </Reveal>

      <dl className="mt-12 grid grid-cols-1 gap-3 xs:grid-cols-2 lg:grid-cols-4">
        {data
          ? stats.map((s) => (
              <div key={s.k} className="card min-w-0 p-5">
                <dt className="mono-label">{s.k}</dt>
                <dd className="mt-2 truncate text-[clamp(20px,2.4vw,28px)] font-medium text-white">{s.node}</dd>
              </div>
            ))
          : Array.from({ length: 4 }, (_, i) => <div key={i} className="skeleton h-[96px]" />)}
      </dl>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <section aria-labelledby="chart-h" className="card min-w-0 p-5 sm:p-7">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="chart-h" className="text-[18px] font-semibold text-white">Last 7 days</h2>
            {today && <p className="mono text-[13px] text-[var(--muted)]">Today: ${today.usd.toLocaleString('en-US', { maximumFractionDigits: 2 })} · {Math.round(today.burned).toLocaleString('en-US')} burned</p>}
          </div>
          <div className="mt-6">{data ? <BurnBars daily={data.daily} height={180} /> : <div className="skeleton h-[180px]" />}</div>
        </section>

        <section aria-labelledby="feed-h" className="card min-w-0 p-5 sm:p-7">
          <h2 id="feed-h" className="text-[18px] font-semibold text-white">Live feed</h2>
          <ul className="mt-4 divide-y divide-[var(--line)]" aria-live="polite">
            {data && data.burns.length === 0 && <li className="py-6 text-[14px] text-[var(--muted)]">{data.tokenAddress ? 'No burns yet. The first buy-back runs once fees pass $100.' : 'No burns yet. They start after $OMY launches on X Layer.'}</li>}
            {data?.burns.slice(0, 8).map((b) => (
              <li key={b.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="mono truncate text-[14px] text-white">{Math.round(b.tokensBurned).toLocaleString('en-US')} OMY</p>
                  <p className="mono text-[12px] text-[var(--muted-2)]">${b.usdSpent.toFixed(2)} · {ago(b.createdAt)}</p>
                </div>
                {b.burnTxHash ? (
                  <a href={explorer(b.chain, b.burnTxHash)} target="_blank" rel="noopener noreferrer" className="mono inline-flex min-h-[44px] shrink-0 items-center gap-1 text-[12px] text-[var(--muted)] hover:text-white" aria-label={`View burn transaction ${b.burnTxHash.slice(0, 10)} on explorer`}>
                    {b.burnTxHash.slice(0, 6)}…{b.burnTxHash.slice(-4)}
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M7 17L17 7M9 7h8v8" /></svg>
                  </a>
                ) : null}
              </li>
            ))}
            {!data && Array.from({ length: 5 }, (_, i) => <li key={i} className="py-3"><div className="skeleton h-9" /></li>)}
          </ul>
        </section>
      </div>

      <div className="mt-4 max-w-[640px]"><ContractAddress address={data?.tokenAddress || undefined} /></div>
    </div>
  );
}
