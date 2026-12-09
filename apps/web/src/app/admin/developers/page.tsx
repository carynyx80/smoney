'use client';
import { useState } from 'react';
import { AdminTable, Mono } from '@/components/app/admin';
import { StatusChip, Tabs } from '@/components/app/primitives';
import { dateTime, relTime } from '@/lib/format';

export default function AdminDevelopers() {
  const [tab, setTab] = useState<'keys' | 'hooks'>('keys');
  return (
    <div className="flex flex-col gap-4">
      <Tabs value={tab} onChange={setTab} items={[{ value: 'keys', label: 'API keys' }, { value: 'hooks', label: 'Webhooks' }]} />
      {tab === 'keys' ? (
        <AdminTable<any>
          path="/v1/admin/api-keys"
          listKey="keys"
          search
          empty="No API keys"
          cols={[
            { key: 'owner', label: 'Owner', render: (k) => `@${k.user?.primaryHandle ?? '—'}` },
            { key: 'name', label: 'Name', render: (k) => k.name },
            { key: 'prefix', label: 'Prefix', render: (k) => <Mono>{k.prefix}••••</Mono> },
            { key: 'mode', label: 'Mode', render: (k) => <Mono>{k.mode}</Mono> },
            { key: 'scopes', label: 'Scopes', render: (k) => <Mono>{(k.scopes ?? []).join(', ')}</Mono> },
            { key: 'usage', label: 'Calls', className: 'text-right', render: (k) => <Mono>{Number(k.usageCount ?? 0).toLocaleString()}</Mono> },
            { key: 'last', label: 'Last used', render: (k) => (k.lastUsedAt ? relTime(k.lastUsedAt) : 'never') },
            { key: 'status', label: 'Status', render: (k) => <StatusChip status={k.revokedAt ? 'revoked' : 'active'} /> },
          ]}
        />
      ) : (
        <AdminTable<any>
          path="/v1/admin/webhooks"
          listKey="webhooks"
          search
          empty="No webhook endpoints"
          cols={[
            { key: 'owner', label: 'Owner', render: (w) => `@${w.user?.primaryHandle ?? '—'}` },
            { key: 'url', label: 'URL', render: (w) => <Mono>{w.url}</Mono> },
            { key: 'events', label: 'Events', render: (w) => <span className="text-[12px] text-[var(--muted)]">{(w.events ?? []).length} events</span> },
            { key: 'fail', label: 'Failed (24h)', className: 'text-right', render: (w) => <Mono>{w.failedDeliveries ?? w.failures ?? 0}</Mono> },
            { key: 'created', label: 'Created', render: (w) => dateTime(w.createdAt) },
            { key: 'status', label: 'Status', render: (w) => <StatusChip status={w.active === false ? 'cancelled' : 'active'} /> },
          ]}
        />
      )}
    </div>
  );
}
