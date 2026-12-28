'use client';
import Link from 'next/link';
import { Metric, ADMIN_NAV } from '@/components/app/admin';
import { Card, ErrorState, Skeleton, SectionTitle } from '@/components/app/primitives';
import { useApi } from '@/lib/hooks';
import { usd } from '@/lib/format';

export default function AdminOverview() {
  const q = useApi<any>('/v1/admin/overview', { refreshInterval: 30_000 });
  const d = q.data ?? {};
  const recon = d.reconciliation;
  return (
    <div className="flex flex-col gap-6">
      {q.loading && <div className="grid gap-3 sm:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-24 !rounded-[20px]" />)}</div>}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {q.data && (
        <>
          {/* API: { users, volume{total,count,last30d,last30dCount}, activeEscrow{total,count}, fees{collected,burn,holderRewards,ops},
              burn{usdSpent,tokensBurned}, deposits{status:count}, payoutsProcessing, openRiskFlags, reconciliation{ok,drift,at}|null, providers[] } */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Metric label="Volume (all time)" value={usd(d.volume?.total ?? 0)} sub={d.volume ? `${usd(d.volume.last30d ?? 0)} last 30 days · ${Number(d.volume.count ?? 0).toLocaleString()} payments` : undefined} />
            <Metric label="Users" value={Number(d.users ?? 0).toLocaleString()} />
            <Metric label="Active escrow" value={usd(d.activeEscrow?.total ?? 0)} sub={d.activeEscrow ? `${d.activeEscrow.count} pending` : undefined} />
            <Metric label="Fees collected" value={usd(d.fees?.collected ?? 0)} sub={d.fees ? `${usd(d.fees.burn ?? 0)} burn · ${usd(d.fees.holderRewards ?? 0)} rewards · ${usd(d.fees.ops ?? 0)} ops` : undefined} />
            <Metric label="Burn total" value={Number(d.burn?.tokensBurned ?? 0).toLocaleString()} sub={`$Okxmoney burned · ${usd(d.burn?.usdSpent ?? 0)} spent`} />
            <Metric label="Reconciliation" value={recon ? (recon.ok ? 'Balanced' : 'Drift') : 'Not run'} tone={recon ? (recon.ok ? 'ok' : 'error') : undefined} sub={recon ? `Drift ${recon.drift}${recon.at ? ` · ${new Date(recon.at).toLocaleString()}` : ''}` : undefined} />
            <Metric label="Cash-outs processing" value={Number(d.payoutsProcessing ?? 0).toLocaleString()} />
            <Metric label="Open risk flags" value={Number(d.openRiskFlags ?? 0).toLocaleString()} tone={d.openRiskFlags ? 'error' : undefined} />
            <Metric label="Providers down" value={String((d.providers ?? []).filter((p: any) => !p.ok || p.disabled).length)} sub={`of ${(d.providers ?? []).length}`} />
          </div>
          {Array.isArray(d.alerts) && d.alerts.length > 0 && (
            <Card><SectionTitle>Alerts</SectionTitle><ul className="flex flex-col gap-2 text-sm">{d.alerts.map((a: any, i: number) => <li key={i} className="text-[var(--warning)]">{typeof a === 'string' ? a : a.message}</li>)}</ul></Card>
          )}
        </>
      )}
      <div className="grid gap-2 sm:grid-cols-3">
        {ADMIN_NAV.slice(1).map((n) => <Link key={n.href} href={n.href} className="card card-hover px-4 py-3 text-sm font-medium">{n.label}</Link>)}
      </div>
    </div>
  );
}
