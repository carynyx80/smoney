'use client';
import { useState } from 'react';
import { Card, EmptyState, ErrorState, SkeletonRows, StatusChip, Toggle, useToast } from '@/components/app/primitives';
import { ConfirmSheet } from '@/components/app/Sheet';
import { api } from '@/lib/api';
import { mutate, useApi } from '@/lib/hooks';
import { asList, relTime } from '@/lib/format';

export default function AdminProviders() {
  const q = useApi<any>('/v1/admin/providers', { refreshInterval: 15_000 });
  const list = asList<any>(q.data, 'providers');
  const [target, setTarget] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const groups = list.reduce<Record<string, any[]>>((acc, p) => { (acc[p.kind ?? p.type ?? 'other'] ??= []).push(p); return acc; }, {});

  const toggle = async (reason: string) => {
    setBusy(true);
    setErr(null);
    try {
      await api(`/v1/admin/providers/${encodeURIComponent(target.name)}/toggle`, { method: 'POST', body: { disabled: !target.disabled, reason } });
      mutate('/v1/admin/providers');
      toast(`${target.name} ${target.disabled ? 'enabled' : 'disabled'}`, 'success');
      setTarget(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {q.loading && <Card><SkeletonRows n={6} /></Card>}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {!q.loading && !q.error && list.length === 0 && <EmptyState title="No providers reported" />}
      {Object.entries(groups).map(([kind, items]) => (
        <Card key={kind} pad={false} className="overflow-x-auto">
          <p className="mono-label px-5 pt-4">{kind}</p>
          <table className="sm-table">
            <thead><tr><th>Provider</th><th>Health</th><th className="text-right">Latency</th><th className="text-right">Error rate</th><th>Last success</th><th className="text-right">Enabled</th></tr></thead>
            <tbody>
              {items.map((p) => (
                <tr key={p.name}>
                  <td className="mono text-[13px]">{p.name}</td>
                  <td><StatusChip status={p.disabled ? 'cancelled' : p.healthy === false ? 'failed' : 'active'} label={p.disabled ? 'Disabled' : p.healthy === false ? 'Unhealthy' : 'Healthy'} /></td>
                  <td className="mono text-right text-[13px]">{p.latencyMs !== undefined ? `${Math.round(p.latencyMs)} ms` : '—'}</td>
                  <td className="mono text-right text-[13px]">{p.errorRate !== undefined ? `${(Number(p.errorRate) * (Number(p.errorRate) <= 1 ? 100 : 1)).toFixed(1)}%` : '—'}</td>
                  <td className="text-[13px] text-[var(--muted)]">{p.lastSuccessAt ? relTime(p.lastSuccessAt) : '—'}</td>
                  <td className="text-right"><div className="inline-block w-14"><Toggle label={<span className="sr-only">Enable {p.name}</span>} checked={!p.disabled} onChange={() => setTarget(p)} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
      <ConfirmSheet open={!!target} onClose={() => setTarget(null)} title={target ? `${target.disabled ? 'Enable' : 'Disable'} ${target.name}?` : ''} body={target?.disabled ? 'Traffic can route to this provider again.' : 'Routers will fail over to other providers. If none are left, the feature shows "Coming soon".'} confirmLabel={target?.disabled ? 'Enable' : 'Disable'} danger={!target?.disabled} requireReason busy={busy} error={err} onConfirm={toggle} />
    </div>
  );
}
