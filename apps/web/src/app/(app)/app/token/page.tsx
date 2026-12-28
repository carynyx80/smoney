'use client';
import { useState } from 'react';
import Link from 'next/link';
import { TOKEN_LAUNCH, TICKER, TIERS, formatUsd, getChain, getTier, tierForStake, type TierId, FEE_SPLIT_BPS } from '@okxmoney/shared';
import { useShell } from '@/components/app/AppShell';
import { Card, CopyRow, ErrorState, InlineError, KV, MobileSubtitle, Notice, PageHeader, SectionTitle, Skeleton, Tabs, useToast, cx } from '@/components/app/primitives';
import { IconExternal, IconFlame } from '@/components/app/icons';
import { api } from '@/lib/api';
import { mutate, useApi } from '@/lib/hooks';
import { relTime, usd } from '@/lib/format';

function num(v: unknown): number {
  const n = Number(String(v ?? 0).replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) ? n : 0;
}
const fmtTok = (v: unknown) => num(v).toLocaleString(undefined, { maximumFractionDigits: 2 });

export default function TokenPage() {
  const { me } = useShell();
  const q = useApi<any>('/v1/token/overview');
  const d = q.data;
  const stake = num(d?.myStake);
  const tierId = (d?.myTier ?? me.user.tier ?? tierForStake(stake).id) as TierId;
  const tier = getTier(tierId);
  const next = TIERS.find((t) => t.minStake > stake);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Token" subtitle={`${TICKER} gives you lower fees and higher limits when you stake it.`} />
      <MobileSubtitle>{TICKER} gives you lower fees and higher limits when you stake it.</MobileSubtitle>
      {q.loading && <div className="grid gap-6 lg:grid-cols-2"><Skeleton className="h-56 !rounded-[20px]" /><Skeleton className="h-56 !rounded-[20px]" /></div>}
      {q.error && !q.loading && <Card><ErrorState error={q.error} onRetry={q.reload} /></Card>}
      {d && (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card className="two-corner-glow flex flex-col gap-4">
              <p className="mono-label">Your tier</p>
              <div className="flex items-end justify-between gap-4">
                <p className="display text-4xl">{tier.name}</p>
                <span className="chip">{tier.feeDiscountBps / 100}% off fees</span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-3"><p className="text-[12px] text-[var(--muted-2)]">Monthly send limit</p><p className="mono">{formatUsd(tier.monthlySendLimit)}</p></div>
                <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-3"><p className="text-[12px] text-[var(--muted-2)]">Monthly card limit</p><p className="mono">{formatUsd(tier.monthlyCardLimit)}</p></div>
              </div>
              <KV k="Staked" v={`${fmtTok(stake)} ${TICKER}`} />
              {next && <p className="text-[13px] text-[var(--muted)]">Stake <span className="mono text-white">{(next.minStake - stake).toLocaleString()}</span> more to reach {next.name} ({next.feeDiscountBps / 100}% off).</p>}
            </Card>
            <StakeCard stake={stake} />
          </div>

          {(FEE_SPLIT_BPS.HOLDER_REWARDS > 0 || Number(d.rewardsPending ?? 0) > 0) && <Rewards pending={d.rewardsPending} claimed={d.rewardsClaimed} />}

          <Card pad={false} className="overflow-x-auto p-2">
            <div className="px-3 pt-3"><SectionTitle>Tiers</SectionTitle></div>
            <table className="sm-table">
              <thead><tr><th>Tier</th><th>Stake</th><th>Fee discount</th><th>Monthly send</th><th>Card / month</th></tr></thead>
              <tbody>
                {TIERS.map((t) => (
                  <tr key={t.id} aria-current={t.id === tier.id ? 'true' : undefined} className={cx(t.id === tier.id && 'bg-white/[.04]')}>
                    <td className="font-medium">{t.name}{t.id === tier.id && <span className="ml-2 text-[11px] text-[var(--accent-b)]">You</span>}</td>
                    <td className="mono">{t.minStake.toLocaleString()}</td>
                    <td className="mono">{t.feeDiscountBps / 100}%</td>
                    <td className="mono">{formatUsd(t.monthlySendLimit)}</td>
                    <td className="mono">{formatUsd(t.monthlyCardLimit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <Card className="flex flex-col gap-4">
            <SectionTitle action={<Link href="/burn" className="flex items-center gap-1 text-[13px] text-[var(--muted)] hover:text-white">Burn Tracker <IconExternal size={13} /></Link>}>Burn Tracker</SectionTitle>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Metric label="Total burned" value={`${fmtTok(d.totalBurned)}`} sub={TICKER} />
              <Metric label="Spent on buy-backs" value={usd(d.totalUsdSpent ?? 0)} />
              {FEE_SPLIT_BPS.HOLDER_REWARDS > 0 && <Metric label="Paid to stakers" value={usd(d.holderRewardsPaid ?? 0)} />}
              <Metric label="Circulating" value={fmtTok(d.circulatingSupply)} sub={TICKER} />
            </div>
            {Array.isArray(d.burns) && d.burns.length > 0 && (
              <ul className="flex flex-col">
                {d.burns.slice(0, 4).map((b: any) => (
                  <li key={b.id ?? b.txHash} className="flex items-center gap-3 border-b border-[var(--line)] py-2.5 text-sm last:border-0">
                    <IconFlame size={16} className="text-[var(--accent-b)]" />
                    <span className="mono flex-1">{fmtTok(b.tokensBurned ?? b.amount)} {TICKER}</span>
                    <span className="mono text-[var(--muted)]">{usd(b.usdSpent ?? b.amountSpent ?? 0)}</span>
                    <span className="text-[12px] text-[var(--muted-2)]">{relTime(b.createdAt ?? b.time)}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[13px] text-[var(--muted)]">{TICKER} is live on {TOKEN_LAUNCH.chain}. The beta runs on test money, so burns have not started. Once real payments open, 10% of every fee buys back {TICKER} and burns it. 90% goes to the treasury for airdrops, marketing and running Okxmoney.</p>
          </Card>

          <Card className="flex flex-col gap-3">
            <SectionTitle>Contract</SectionTitle>
            {d.tokenAddress ? <CopyRow value={d.tokenAddress} label={`${TICKER} on ${getChain(d.chain)?.name ?? TOKEN_LAUNCH.chain}`} /> : <p className="text-sm">The contract address is not available right now.</p>}
            <p className="text-[13px] text-[var(--muted)]">The token is an ERC-20 token on X Layer mainnet. Buy-backs and burns happen on X Layer. Okxmoney works fully without holding any token.</p>
          </Card>
        </>
      )}
    </div>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-3"><p className="text-[12px] text-[var(--muted-2)]">{label}</p><p className="mono truncate text-lg">{value}</p>{sub && <p className="text-[11px] text-[var(--muted-2)]">{sub}</p>}</div>;
}

function StakeCard({ stake }: { stake: number }) {
  const [mode, setMode] = useState<'stake' | 'unstake'>('stake');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const n = Number(amount);
  const preview = tierForStake(mode === 'stake' ? stake + (n || 0) : Math.max(0, stake - (n || 0)));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // API takes whole tokens only.
    if (!n || n <= 0 || !Number.isInteger(n)) { setErr('Enter a whole number of tokens'); return; }
    if (mode === 'unstake' && n > stake) { setErr('That is more than you have staked'); return; }
    setBusy(true);
    setErr(null);
    try {
      await api(`/v1/token/${mode}`, { method: 'POST', body: { amount: String(n) }, idempotent: true });
      toast(mode === 'stake' ? 'Staked' : 'Unstaked', 'success');
      setAmount('');
      mutate('/v1/token/overview');
      mutate('/v1/me');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card as="form" onSubmit={submit} className="flex flex-col gap-4">
      <Tabs value={mode} onChange={setMode} size="sm" items={[{ value: 'stake', label: 'Stake' }, { value: 'unstake', label: 'Unstake' }]} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor="stake-amt" className="text-[13px] font-medium">Amount ({TICKER})</label>
        <input id="stake-amt" className="input mono" inputMode="numeric" placeholder="1000" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} />
      </div>
      {n > 0 && <p className="text-[13px] text-[var(--muted)]">After this you&apos;ll be <span className="text-white">{preview.name}</span> ({preview.feeDiscountBps / 100}% off fees).</p>}
      <Notice>Beta stakes are off-chain accounting. No real tokens move.</Notice>
      <InlineError>{err}</InlineError>
      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Working…' : mode === 'stake' ? 'Stake' : 'Unstake'}</button>
    </Card>
  );
}

function Rewards({ pending, claimed }: { pending?: string; claimed?: string }) {
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const has = num(pending) > 0;
  const claim = async () => {
    setBusy(true);
    try {
      const r = await api<{ claimed?: string }>('/v1/token/rewards/claim', { method: 'POST', body: {}, idempotent: true });
      toast(`${usd(r?.claimed ?? pending ?? 0)} added to your balance`, 'success');
      mutate('/v1/token/overview');
      mutate('/v1/me');
      mutate('/v1/activity');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div><p className="mono-label">Rewards to claim</p><p className="mono mt-1 text-3xl">{usd(pending ?? 0)}</p><p className="text-[13px] text-[var(--muted)]">Paid weekly to stakers from fees, in USD to your balance.</p></div>
        <button type="button" className="btn btn-primary" disabled={!has || busy} onClick={claim}>{busy ? 'Claiming…' : 'Claim'}</button>
      </div>
      {num(claimed) > 0 && <p className="border-t border-[var(--line)] pt-2 text-[13px] text-[var(--muted)]">Claimed so far <span className="mono text-white">{usd(claimed ?? 0)}</span></p>}
    </Card>
  );
}
