'use client';
import { useState } from 'react';
import { ActionButton, AdminTable, Mono } from '@/components/app/admin';
import { StatusChip, Tabs } from '@/components/app/primitives';
import { dateTime, usd } from '@/lib/format';

export default function AdminCashouts() {
  const [f, setF] = useState<'all' | 'PROCESSING' | 'SENT' | 'FAILED'>('all');
  return (
    <div className="flex flex-col gap-4">
      <Tabs value={f} onChange={setF} size="sm" items={[{ value: 'all', label: 'All' }, { value: 'PROCESSING', label: 'Processing' }, { value: 'SENT', label: 'Sent' }, { value: 'FAILED', label: 'Failed' }]} />
      <AdminTable<any>
        path={f === 'all' ? '/v1/admin/payouts' : `/v1/admin/payouts?status=${f}`}
        listKey="payouts"
        search
        empty="No cash-outs"
        cols={[
          { key: 'when', label: 'When', render: (p) => dateTime(p.createdAt) },
          { key: 'user', label: 'User', render: (p) => `@${p.user?.primaryHandle ?? '—'}` },
          { key: 'country', label: 'Country', render: (p) => p.country ?? p.beneficiary?.country ?? '—' },
          { key: 'prov', label: 'Provider', render: (p) => <Mono>{p.provider ?? '—'}</Mono> },
          { key: 'amt', label: 'Amount', className: 'text-right', render: (p) => <Mono>{usd(p.amount ?? p.amountUsdc)}</Mono> },
          { key: 'recv', label: 'They receive', className: 'text-right', render: (p) => <Mono>{p.receiveAmount ? `${Number(p.receiveAmount).toLocaleString()} ${p.receiveCurrency ?? ''}` : '—'}</Mono> },
          { key: 'status', label: 'Status', render: (p) => <StatusChip status={p.status} /> },
        ]}
        actions={(p) => {
          const s = String(p.status).toUpperCase();
          return (
            <>
              {(s === 'FAILED' || s === 'PROCESSING') && <ActionButton label="Retry" path={`/v1/admin/payouts/${p.id}/retry`} revalidate="/v1/admin/payouts">Re-submits the payout to the provider.</ActionButton>}
              {s === 'PROCESSING' && <ActionButton label="Mark failed" danger path={`/v1/admin/payouts/${p.id}/fail`} revalidate="/v1/admin/payouts">Marks the payout failed and refunds the user&apos;s balance.</ActionButton>}
            </>
          );
        }}
      />
    </div>
  );
}
