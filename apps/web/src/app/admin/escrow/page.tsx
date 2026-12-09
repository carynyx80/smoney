'use client';
import { ActionButton, AdminTable, Mono } from '@/components/app/admin';
import { StatusChip } from '@/components/app/primitives';
import { dateTime, relTime, usd } from '@/lib/format';

function ageDays(iso?: string) {
  if (!iso) return 0;
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}

export default function AdminEscrow() {
  return (
    <AdminTable<any>
      path="/v1/admin/escrows"
      listKey="escrows"
      search
      empty="No escrows"
      cols={[
        { key: 'sender', label: 'Sender', render: (e) => `@${e.sender?.primaryHandle ?? e.senderHandle ?? '—'}` },
        { key: 'to', label: 'To', render: (e) => <Mono>{e.platform}:{e.handleNormalised ?? e.handle ?? (e.phoneHash ? 'phone' : '')}</Mono> },
        { key: 'amount', label: 'Amount', className: 'text-right', render: (e) => <Mono>{usd(e.amount)}</Mono> },
        { key: 'fee', label: 'Fee', className: 'text-right', render: (e) => <Mono>{usd(e.feeAmount ?? e.fee ?? 0)}</Mono> },
        { key: 'age', label: 'Age', render: (e) => <span className={ageDays(e.createdAt) >= 21 ? 'text-[var(--warning)]' : ''}>{ageDays(e.createdAt)} d</span> },
        { key: 'exp', label: 'Expires', render: (e) => <span title={dateTime(e.expiresAt)}>{relTime(e.expiresAt)}</span> },
        { key: 'status', label: 'Status', render: (e) => <StatusChip status={e.status} /> },
      ]}
      actions={(e) => (String(e.status).toUpperCase() === 'PENDING' ? (
        <ActionButton label="Force refund" danger path={`/v1/admin/escrows/${e.id}/refund`} revalidate="/v1/admin/escrows">Refunds {usd(e.amount)} plus fee to the sender and kills the claim link.</ActionButton>
      ) : null)}
    />
  );
}
