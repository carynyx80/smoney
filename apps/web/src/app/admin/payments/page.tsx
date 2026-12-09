'use client';
import { AdminTable, Mono } from '@/components/app/admin';
import { StatusChip } from '@/components/app/primitives';
import { dateTime, usd } from '@/lib/format';

export default function AdminPayments() {
  return (
    <AdminTable<any>
      path="/v1/admin/payments"
      listKey="payments"
      search
      empty="No payments found"
      cols={[
        { key: 'when', label: 'When', render: (p) => dateTime(p.createdAt) },
        { key: 'type', label: 'Type', render: (p) => <Mono>{p.type}</Mono> },
        { key: 'from', label: 'From', render: (p) => `@${p.sender?.primaryHandle ?? p.senderHandle ?? '—'}` },
        { key: 'to', label: 'To', render: (p) => <Mono>{p.toPlatform ?? p.to?.platform}:{p.toHandle ?? p.to?.handle}</Mono> },
        { key: 'amount', label: 'Amount', className: 'text-right', render: (p) => <Mono>{usd(p.amount)}</Mono> },
        { key: 'fee', label: 'Fee', className: 'text-right', render: (p) => <Mono>{usd(p.fee ?? 0)}</Mono> },
        { key: 'status', label: 'Status', render: (p) => <StatusChip status={p.status} /> },
        { key: 'id', label: 'Id', render: (p) => <Mono title={p.id}>{String(p.id).slice(-10)}</Mono> },
      ]}
    />
  );
}
