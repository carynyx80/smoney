'use client';
import { useState } from 'react';
import { ActionButton, AdminTable, Mono } from '@/components/app/admin';
import { SectionTitle, StatusChip, Tabs } from '@/components/app/primitives';
import { useApi } from '@/lib/hooks';
import { asList, dateTime, usd } from '@/lib/format';

export default function AdminCashouts() {
  const [f, setF] = useState<'all' | 'PROCESSING' | 'SENT' | 'FAILED'>('all');
  return (
    <div className="flex flex-col gap-4">
      <WithdrawalsToReview />
      <Tabs value={f} onChange={setF} size="sm" items={[{ value: 'all', label: 'All' }, { value: 'PROCESSING', label: 'Processing' }, { value: 'SENT', label: 'Sent' }, { value: 'FAILED', label: 'Failed' }]} />
      <AdminTable<any>
        path={f === 'all' ? '/v1/admin/payouts' : `/v1/admin/payouts?status=${f}`}
        listKey="payouts"
        search
        empty="No cash-outs"
        cols={[
          { key: 'when', label: 'When', render: (p) => dateTime(p.createdAt) },
          { key: 'user', label: 'User', render: (p) => (p.user ? `@${p.user}` : '—') },
          { key: 'country', label: 'Country', render: (p) => p.country ?? p.beneficiary?.country ?? '—' },
          { key: 'prov', label: 'Provider', render: (p) => <Mono>{p.provider ?? '—'}</Mono> },
          { key: 'amt', label: 'Amount', className: 'text-right', render: (p) => <Mono>{usd(p.amount)}</Mono> },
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

const REVIEW = '/v1/admin/withdrawals/review';

/** Wallet withdrawals signed on a network Okxmoney no longer uses. Hidden when there are none. */
function WithdrawalsToReview() {
  const q = useApi<any>(REVIEW);
  if (!asList<any>(q.data, 'items').length) return null;
  return (
    <div>
      <SectionTitle>Wallet withdrawals to check</SectionTitle>
      <p className="mb-3 text-[13px] text-[var(--muted)]">These were signed on a network we no longer use, so they cannot be confirmed automatically. Open the explorer link: if the transfer succeeded, mark it sent; refund only if it failed or never appeared.</p>
      <AdminTable<any>
        path={REVIEW}
        listKey="items"
        cols={[
          { key: 'when', label: 'When', render: (w) => dateTime(w.createdAt) },
          { key: 'user', label: 'User', render: (w) => `@${w.user}` },
          { key: 'net', label: 'Network', render: (w) => w.networkName },
          { key: 'amt', label: 'Amount', className: 'text-right', render: (w) => <Mono>{usd(w.amount)} {w.token}</Mono> },
          { key: 'tx', label: 'Tx', render: (w) => (w.explorerUrl ? <a href={w.explorerUrl} target="_blank" rel="noopener noreferrer" className="underline">Explorer</a> : <Mono>{w.txHash}</Mono>) },
        ]}
        actions={(w) => (
          <>
            <ActionButton label="Mark sent" path={`/v1/admin/withdrawals/${w.id}/resolve`} body={{ outcome: 'sent' }} revalidate={REVIEW}>The transfer succeeded on the explorer. The user is told it was sent.</ActionButton>
            <ActionButton label="Refund" danger path={`/v1/admin/withdrawals/${w.id}/resolve`} body={{ outcome: 'refund' }} revalidate={REVIEW}>Only if the transfer failed or never appeared. The full amount goes back to the user&apos;s balance.</ActionButton>
          </>
        )}
      />
    </div>
  );
}
