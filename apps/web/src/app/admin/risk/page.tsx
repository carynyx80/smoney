'use client';
import { ActionButton, AdminTable, Mono } from '@/components/app/admin';
import { StatusChip } from '@/components/app/primitives';
import { dateTime } from '@/lib/format';

const ACTIONS = [
  { a: 'warn', label: 'Warn', danger: false },
  { a: 'limit', label: 'Limit', danger: true },
  { a: 'freeze', label: 'Freeze', danger: true },
  { a: 'clear', label: 'Clear', danger: false },
] as const;

export default function AdminRisk() {
  return (
    <AdminTable<any>
      path="/v1/admin/risk"
      listKey="flags"
      search
      empty="No risk flags"
      cols={[
        { key: 'when', label: 'Raised', render: (r) => dateTime(r.createdAt) },
        { key: 'user', label: 'User', render: (r) => `@${r.user?.primaryHandle ?? '—'}` },
        { key: 'kind', label: 'Rule', render: (r) => <Mono>{r.kind ?? r.type ?? r.rule}</Mono> },
        { key: 'score', label: 'Score', render: (r) => <Mono>{r.score ?? '—'}</Mono> },
        { key: 'detail', label: 'Detail', render: (r) => <span className="text-[13px] text-[var(--muted)]">{typeof r.details === 'string' ? r.details : r.details ? JSON.stringify(r.details).slice(0, 80) : ''}</span> },
        { key: 'status', label: 'Status', render: (r) => <StatusChip status={r.status} /> },
      ]}
      actions={(r) => ACTIONS.map((x) => (
        <ActionButton key={x.a} label={x.label} danger={x.danger} path={`/v1/admin/risk/${r.id}/action`} body={{ action: x.a }} revalidate={['/v1/admin/risk', '/v1/admin/users']}>
          {x.a === 'freeze' ? 'Freezes the account: no sends, cash-outs or card spend.' : x.a === 'limit' ? 'Lowers the user to unverified limits.' : x.a === 'warn' ? 'Sends the user a warning notice.' : 'Closes the flag with no action.'}
        </ActionButton>
      ))}
    />
  );
}
