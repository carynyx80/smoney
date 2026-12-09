'use client';
import { AdminTable, Mono } from '@/components/app/admin';
import { StatusChip } from '@/components/app/primitives';
import { dateTime } from '@/lib/format';

export default function AdminKyc() {
  return (
    <AdminTable<any>
      path="/v1/admin/kyc"
      listKey="cases"
      search
      empty="No KYC cases"
      cols={[
        { key: 'when', label: 'Submitted', render: (k) => dateTime(k.createdAt) },
        { key: 'user', label: 'User', render: (k) => `@${k.user?.primaryHandle ?? '—'}` },
        { key: 'prov', label: 'Provider', render: (k) => <Mono>{k.provider ?? '—'}</Mono> },
        { key: 'level', label: 'Level', render: (k) => <Mono>{k.level ?? '—'}</Mono> },
        { key: 'country', label: 'Country', render: (k) => k.country ?? '—' },
        { key: 'status', label: 'Status', render: (k) => <StatusChip status={k.status} /> },
        { key: 'reason', label: 'Notes', render: (k) => <span className="text-[13px] text-[var(--muted)]">{k.rejectionReason ?? k.reason ?? ''}</span> },
      ]}
    />
  );
}
