'use client';
import Link from 'next/link';
import { Metric, ADMIN_NAV } from '@/components/app/admin';
import { Card, ErrorState, Skeleton, SectionTitle } from '@/components/app/primitives';
import { useApi } from '@/lib/hooks';
import { usd } from '@/lib/format';

export default function AdminOverview() {
  const q = useApi<any>('/v1/admin/overview', { refreshInterval: 30_000 });
  const d = q.data ?? {};
  const recon = d.reconciliation ?? d.lastReconciliation;
  return (
    <div className="flex flex-col gap-6">
      {q.loading && <div className="grid gap-3 sm:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-24 !rounded-[20px]" />)}</div>}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {q.data && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Metric label="Volume (all time)" value={usd(d.volume ?? d.totalVolume ?? 0)} sub={d.volume24h !== undefined ? `${usd(d.volume24h)} last 24h` : undefined} />
            <Metric label="Users" value={Number(d.users ?? d.userCount ?? 0).toLocaleString()} sub={d.newUsers24h !== undefined ? `+${d.newUsers24h} today` : undefined} />
            <Metric label="Active escrow" value={usd(d.activeEscrowTotal ?? d.escrowTotal ?? 0)} sub={d.activeEscrowCount !== undefined ? `${d.activeEscrowCount} pending` : undefined} />
            <Metric label="Fees collected" value={usd(d.feesCollected ?? d.fees ?? 0)} />
            <Metric label="Burn total" value={Number(d.burnTotal ?? d.totalBurned ?? 0).toLocaleString()} sub="$SMONEY burned" />
            <Metric label="Reconciliation" value={recon ? (recon.ok ? 'Balanced' : 'Drift') : 'Not run'} tone={recon ? (recon.ok ? 'ok' : 'error') : undefined} sub={recon?.drift !== undefined ? `Drift ${usd(recon.drift)}` : undefined} />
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
