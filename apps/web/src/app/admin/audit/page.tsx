'use client';
import { useState } from 'react';
import { AdminTable, Mono } from '@/components/app/admin';
import { Sheet } from '@/components/app/Sheet';
import { dateTime } from '@/lib/format';

export default function AdminAudit() {
  const [open, setOpen] = useState<any>(null);
  return (
    <>
      <AdminTable<any>
        path="/v1/admin/audit"
        listKey="logs"
        search
        empty="No audit entries"
        cols={[
          { key: 'when', label: 'When', render: (a) => dateTime(a.createdAt) },
          { key: 'who', label: 'Who', render: (a) => (a.actor === 'system' ? 'system' : a.actor ? `@${a.actor}` : a.actorId ? <Mono>{String(a.actorId).slice(-8)}</Mono> : 'system') },
          { key: 'what', label: 'Action', render: (a) => <Mono>{a.action}</Mono> },
          { key: 'target', label: 'Target', render: (a) => <Mono>{a.target ?? '—'}</Mono> },
          { key: 'reason', label: 'Reason', render: (a) => <span className="text-[13px] text-[var(--muted)]">{a.reason ?? ''}</span> },
        ]}
        actions={(a) => (a.before || a.after ? <button type="button" className="btn btn-ghost !h-8 !px-3 text-[12px]" onClick={() => setOpen(a)}>Diff</button> : null)}
      />
      <Sheet open={!!open} onClose={() => setOpen(null)} title="Before and after" variant="drawer">
        {open && (
          <div className="flex flex-col gap-3 pb-4">
            <p className="mono text-[13px]">{open.action} · {dateTime(open.createdAt)}</p>
            <p className="mono-label">Before</p>
            <pre className="sm-code max-h-72 overflow-auto">{JSON.stringify(open.before ?? null, null, 2)}</pre>
            <p className="mono-label">After</p>
            <pre className="sm-code max-h-72 overflow-auto">{JSON.stringify(open.after ?? null, null, 2)}</pre>
          </div>
        )}
      </Sheet>
    </>
  );
}
