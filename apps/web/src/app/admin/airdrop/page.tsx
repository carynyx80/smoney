'use client';
import { useState } from 'react';
import { ActionButton, AdminTable, Mono } from '@/components/app/admin';
import { StatusChip, Tabs } from '@/components/app/primitives';
import { dateTime } from '@/lib/format';

const STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

/** Review beta airdrop posts: approve adds the bonus points, reject removes them. */
export default function AdminAirdropPosts() {
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('PENDING');
  const path = `/v1/admin/airdrop/submissions?status=${status}`;
  return (
    <div className="flex flex-col gap-4">
      <Tabs value={status} onChange={(v) => setStatus(v as (typeof STATUSES)[number])} items={STATUSES.map((s) => ({ value: s, label: s === 'PENDING' ? 'To review' : s.charAt(0) + s.slice(1).toLowerCase() }))} />
      <AdminTable<any>
        path={path}
        listKey="items"
        search
        empty={status === 'PENDING' ? 'Nothing to review' : 'None yet'}
        cols={[
          { key: 'when', label: 'Submitted', render: (r) => dateTime(r.createdAt) },
          { key: 'user', label: 'User', render: (r) => <Mono>@{r.handle}</Mono> },
          { key: 'platform', label: 'Where', render: (r) => r.platform },
          { key: 'url', label: 'Post', render: (r) => <a href={r.url} target="_blank" rel="noopener noreferrer" className="mono underline">{String(r.url).replace(/^https:\/\//, '').slice(0, 48)}</a> },
          { key: 'status', label: 'Status', render: (r) => <StatusChip status={r.status} /> },
        ]}
        actions={(r) => [
          r.status !== 'APPROVED' && <ActionButton key="a" label="Approve" method="PATCH" path={`/v1/admin/airdrop/submissions/${r.id}`} body={{ status: 'APPROVED' }} revalidate={path}>@{r.handle} gets +10 bonus points for this post.</ActionButton>,
          r.status !== 'REJECTED' && <ActionButton key="r" label="Reject" danger method="PATCH" path={`/v1/admin/airdrop/submissions/${r.id}`} body={{ status: 'REJECTED' }} revalidate={path}>Removes any bonus from this post. If it was their only post, the post task is undone. Your reason is shown to the user.</ActionButton>,
        ]}
      />
    </div>
  );
}
