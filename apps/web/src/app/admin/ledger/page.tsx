'use client';
import { useState } from 'react';
import { AdminTable, Metric, Mono } from '@/components/app/admin';
import { Card, ErrorState, KV, SectionTitle, Skeleton, Tabs, useToast } from '@/components/app/primitives';
import { ConfirmSheet } from '@/components/app/Sheet';
import { api } from '@/lib/api';
import { mutate, useApi } from '@/lib/hooks';
import { dateTime, usd } from '@/lib/format';

export default function AdminLedger() {
  const [tab, setTab] = useState<'tx' | 'accounts' | 'recon'>('tx');
  return (
    <div className="flex flex-col gap-4">
      <Tabs value={tab} onChange={setTab} items={[{ value: 'tx', label: 'Transactions' }, { value: 'accounts', label: 'Account balances' }, { value: 'recon', label: 'Reconciliation' }]} />
      {tab === 'tx' && (
        <AdminTable<any>
          path="/v1/admin/ledger/transactions"
          listKey="transactions"
          search
          empty="No ledger transactions"
          cols={[
            { key: 'when', label: 'When', render: (t) => dateTime(t.createdAt) },
            { key: 'type', label: 'Type', render: (t) => <Mono>{t.type}</Mono> },
            { key: 'mode', label: 'Mode', render: (t) => t.mode ?? 'LIVE' },
            { key: 'entries', label: 'Entries (balanced)', render: (t) => (
              <ul className="flex flex-col gap-0.5">
                {(t.entries ?? []).map((e: any, i: number) => (
                  <li key={e.id ?? i} className="mono text-[12px]"><span className={e.direction === 'DEBIT' ? 'text-[var(--error)]' : 'text-[var(--success)]'}>{e.direction === 'DEBIT' ? 'DR' : 'CR'}</span> {usd(e.amount)} <span className="text-[var(--muted-2)]">{e.accountType ?? e.account?.type ?? ''} {e.accountId?.slice(-6)}</span></li>
                ))}
              </ul>
            ) },
            { key: 'id', label: 'Id', render: (t) => <Mono title={t.id}>{String(t.id).slice(-10)}</Mono> },
          ]}
        />
      )}
      {tab === 'accounts' && (
        <AdminTable<any>
          path="/v1/admin/ledger/accounts"
          listKey="accounts"
          empty="No accounts"
          cols={[
            { key: 'type', label: 'Type', render: (a) => <Mono>{a.type}</Mono> },
            { key: 'mode', label: 'Mode', render: (a) => a.mode ?? 'LIVE' },
            { key: 'user', label: 'User', render: (a) => (a.user?.primaryHandle ? `@${a.user.primaryHandle}` : a.userId ? <Mono>{a.userId.slice(-8)}</Mono> : '—') },
            { key: 'bal', label: 'Balance', className: 'text-right', render: (a) => <Mono>{usd(a.balance ?? a.cachedBalance ?? 0)}</Mono> },
          ]}
        />
      )}
      {tab === 'recon' && <Recon />}
    </div>
  );
}

function Recon() {
  const q = useApi<any>('/v1/admin/ledger/reconciliation');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const d = q.data?.latest ?? q.data;
  const runs: any[] = q.data?.runs ?? [];
  const run = async (reason: string) => {
    setBusy(true);
    setErr(null);
    try {
      await api('/v1/admin/ledger/reconcile', { method: 'POST', body: { reason } });
      mutate('/v1/admin/ledger/reconciliation');
      toast('Reconciliation finished', 'success');
      setOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      {q.loading && <Skeleton className="h-32 !rounded-[20px]" />}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      {d && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Metric label="Status" value={d.ok ? 'Balanced' : d.ok === false ? 'Drift detected' : 'Unknown'} tone={d.ok ? 'ok' : d.ok === false ? 'error' : undefined} />
          <Metric label="Drift" value={usd(d.drift ?? 0)} tone={d.drift && String(d.drift) !== '0' ? 'warn' : undefined} />
          <Metric label="Last run" value={<span className="text-base">{dateTime(d.createdAt ?? d.ranAt) || '—'}</span>} />
        </div>
      )}
      {d?.details && <Card><SectionTitle>Details</SectionTitle><pre className="sm-code max-h-80 overflow-auto">{JSON.stringify(d.details, null, 2)}</pre></Card>}
      {runs.length > 0 && <Card><SectionTitle>History</SectionTitle>{runs.map((r, i) => <KV key={r.id ?? i} k={dateTime(r.createdAt)} v={`${r.ok ? 'OK' : 'DRIFT'} · ${usd(r.drift ?? 0)}`} />)}</Card>}
      <button type="button" className="btn btn-primary self-start" onClick={() => setOpen(true)}>Run reconciliation now</button>
      <ConfirmSheet open={open} onClose={() => setOpen(false)} title="Run reconciliation?" body="Compares the ledger against the company wallet and provider balances." confirmLabel="Run" requireReason busy={busy} error={err} onConfirm={run} />
    </div>
  );
}
