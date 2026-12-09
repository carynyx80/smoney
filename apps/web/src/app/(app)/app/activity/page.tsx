'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ActivityDrawer, ActivityRow, type ActivityItem } from '@/components/app/Activity';
import { Card, EmptyState, ErrorState, MobileSubtitle, PageHeader, SkeletonRows, Spinner, Tabs } from '@/components/app/primitives';
import { IconActivity, IconSearch } from '@/components/app/icons';
import { api } from '@/lib/api';
import { useApi, useDebounced } from '@/lib/hooks';
import { asList } from '@/lib/format';

const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'sent', label: 'Sent' },
  { value: 'received', label: 'Received' },
  { value: 'card', label: 'Card' },
  { value: 'add_money', label: 'Add money' },
  { value: 'cash_out', label: 'Cash out' },
  { value: 'fees', label: 'Fees' },
] as const;
type Filter = (typeof FILTERS)[number]['value'];

const STATUSES = ['all', 'pending', 'claimed', 'refunded', 'completed', 'failed'] as const;

export default function ActivityPage() {
  const [filter, setFilter] = useState<Filter>('all');
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('all');
  const [search, setSearch] = useState('');
  const dq = useDebounced(search.trim(), 300);
  const [open, setOpen] = useState<ActivityItem | null>(null);
  const [more, setMore] = useState<ActivityItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [deepLink, setDeepLink] = useState<string | null>(null);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const f = p.get('filter') as Filter | null;
    if (f && FILTERS.some((x) => x.value === f)) setFilter(f);
    setDeepLink(p.get('id'));
  }, []);

  const params = new URLSearchParams();
  if (filter !== 'all') params.set('filter', filter);
  if (dq) params.set('q', dq);
  const key = `/v1/activity${params.toString() ? `?${params}` : ''}`;
  const q = useApi<any>(key);
  useEffect(() => { setMore([]); setCursor(null); }, [key]);
  useEffect(() => { setCursor(q.data?.nextCursor ?? null); }, [q.data]);

  const items = [...asList<ActivityItem>(q.data), ...more].filter((i) => status === 'all' || i.status === status);

  useEffect(() => {
    if (!deepLink || !q.data) return;
    const hit = asList<ActivityItem>(q.data).find((i) => i.id === deepLink);
    if (hit) setOpen(hit);
    setDeepLink(null);
  }, [deepLink, q.data]);

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const p = new URLSearchParams(params);
      p.set('cursor', cursor);
      const r = await api<any>(`/v1/activity?${p}`);
      setMore((m) => [...m, ...asList<ActivityItem>(r)]);
      setCursor(r?.nextCursor ?? null);
    } finally {
      setLoadingMore(false);
    }
  };

  return (
    <div>
      <PageHeader title="Activity" subtitle="Everything that moved in and out of your balance." />
      <MobileSubtitle>Everything that moved in and out of your balance.</MobileSubtitle>
      <div className="mb-4 flex flex-col gap-3">
        <div className="relative">
          <IconSearch size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--muted-2)]" />
          <input className="input !pl-11" type="search" placeholder="Search names, handles, notes" aria-label="Search activity" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Tabs value={filter} onChange={setFilter} items={FILTERS.map((f) => ({ value: f.value, label: f.label }))} size="sm" />
        <div className="no-scrollbar flex gap-1.5 overflow-x-auto" role="group" aria-label="Status">
          {STATUSES.map((s) => (
            <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className={status === s ? 'chip !py-1' : 'inline-flex shrink-0 items-center rounded-full border border-[var(--line)] px-2.5 py-1 text-[12px] text-[var(--muted)] hover:text-white'}>
              {s === 'all' ? 'Any status' : s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>
      <Card pad={false} className="p-2">
        {q.loading && <div className="p-3"><SkeletonRows n={8} /></div>}
        {q.error && !q.loading && <ErrorState error={q.error} onRetry={q.reload} />}
        {!q.loading && !q.error && items.length === 0 && (
          <EmptyState icon={<IconActivity />} title={dq || filter !== 'all' || status !== 'all' ? 'Nothing matches' : 'No activity yet'} body={dq || filter !== 'all' ? 'Try a different filter or search.' : 'Payments, top-ups, card spending and cash-outs appear here.'} action={!dq && filter === 'all' ? <Link href="/app/send" className="btn btn-primary !h-10">Send money</Link> : undefined} />
        )}
        {items.map((i) => <ActivityRow key={i.id} item={i} onOpen={setOpen} />)}
        {cursor && !q.loading && (
          <div className="flex justify-center p-3">
            <button type="button" className="btn btn-ghost !h-10 !gap-2" onClick={loadMore} disabled={loadingMore}>{loadingMore && <Spinner />} Load more</button>
          </div>
        )}
      </Card>
      <ActivityDrawer item={open} onClose={() => setOpen(null)} />
    </div>
  );
}
