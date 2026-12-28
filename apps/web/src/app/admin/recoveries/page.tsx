'use client';
import { getChain } from '@okxmoney/shared';
import { ActionButton, AdminTable, Mono } from '@/components/app/admin';
import { StatusChip } from '@/components/app/primitives';
import { dateTime, shortAddr, usd } from '@/lib/format';

const NEXT: Record<string, string[]> = { OPEN: ['INVESTIGATING', 'REJECTED'], INVESTIGATING: ['RECOVERED', 'REJECTED'] };
const LABEL: Record<string, string> = { INVESTIGATING: 'Investigate', RECOVERED: 'Mark recovered', REJECTED: 'Reject' };

export default function AdminRecoveries() {
  return (
    <AdminTable<any>
      path="/v1/admin/recoveries"
      listKey="recoveries"
      search
      empty="No recovery tickets"
      cols={[
        { key: 'when', label: 'Filed', render: (r) => dateTime(r.createdAt) },
        { key: 'user', label: 'User', render: (r) => (r.userId ? <Mono title={r.userId}>{String(r.userId).slice(-8)}</Mono> : '—') },
        { key: 'net', label: 'Network', render: (r) => getChain(r.network)?.name ?? r.network },
        { key: 'tok', label: 'Token', render: (r) => r.token },
        { key: 'amt', label: 'Amount', className: 'text-right', render: (r) => (r.amount ? <Mono>{usd(r.amount)}</Mono> : '—') },
        { key: 'tx', label: 'Tx hash', render: (r) => <Mono title={r.txHash}>{shortAddr(r.txHash ?? '', 8)}</Mono> },
        { key: 'status', label: 'Status', render: (r) => <StatusChip status={r.status} /> },
      ]}
      actions={(r) => (NEXT[String(r.status).toUpperCase()] ?? []).map((s) => (
        <ActionButton key={s} label={LABEL[s]!} danger={s === 'REJECTED'} method="PATCH" path={`/v1/admin/recoveries/${r.id}`} body={{ status: s }} revalidate="/v1/admin/recoveries">Ticket for {shortAddr(r.txHash ?? '', 8)} moves to {s.toLowerCase()}. The user is notified.</ActionButton>
      ))}
    />
  );
}
