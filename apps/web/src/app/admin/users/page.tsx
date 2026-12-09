'use client';
import { ActionButton, AdminTable, Mono } from '@/components/app/admin';
import { Avatar, StatusChip } from '@/components/app/primitives';
import { dateTime, usd } from '@/lib/format';

export default function AdminUsers() {
  return (
    <AdminTable<any>
      path="/v1/admin/users"
      listKey="users"
      search
      empty="No users found"
      cols={[
        { key: 'user', label: 'User', render: (u) => <span className="flex items-center gap-2"><Avatar src={u.avatarUrl} name={u.displayName} size={28} /><span><span className="block">{u.displayName}</span><Mono>@{u.primaryHandle}</Mono></span></span> },
        { key: 'role', label: 'Role', render: (u) => <Mono>{u.role}</Mono> },
        { key: 'kyc', label: 'KYC', render: (u) => <Mono>{u.kycLevel}</Mono> },
        { key: 'tier', label: 'Tier', render: (u) => <Mono>{u.tier}</Mono> },
        { key: 'bal', label: 'Balance', className: 'text-right', render: (u) => <Mono>{u.balance !== undefined ? usd(u.balance) : '—'}</Mono> },
        { key: 'joined', label: 'Joined', render: (u) => dateTime(u.createdAt) },
        { key: 'status', label: 'Status', render: (u) => <StatusChip status={u.status} /> },
      ]}
      actions={(u) => {
        const s = String(u.status).toUpperCase();
        return (
          <>
            {s !== 'FROZEN' && <ActionButton label="Freeze" danger path={`/v1/admin/users/${u.id}/freeze`} revalidate="/v1/admin/users">@{u.primaryHandle} can&apos;t send, cash out or spend until unfrozen.</ActionButton>}
            {s === 'ACTIVE' && <ActionButton label="Limit" path={`/v1/admin/users/${u.id}/limit`} revalidate="/v1/admin/users">Drops @{u.primaryHandle} to unverified limits.</ActionButton>}
            {(s === 'FROZEN' || s === 'LIMITED') && <ActionButton label="Restore" path={`/v1/admin/users/${u.id}/unfreeze`} revalidate="/v1/admin/users">Restores normal access for @{u.primaryHandle}.</ActionButton>}
          </>
        );
      }}
    />
  );
}
