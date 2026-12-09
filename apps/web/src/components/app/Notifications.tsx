'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { mutate, useApi } from '@/lib/hooks';
import { asList, relTime } from '@/lib/format';
import { Sheet } from './Sheet';
import { EmptyState, ErrorState, SkeletonRows, cx } from './primitives';
import { IconBell } from './icons';

interface Notif { id: string; type: string; title: string; body?: string; data?: any; readAt?: string | null; read?: boolean; createdAt: string }

function hrefFor(n: Notif): string | null {
  switch (n.type) {
    case 'checkout.approval': return n.data?.approvalId ? `/approve/${n.data.approvalId}` : n.data?.checkoutId ? `/approve/${n.data.checkoutId}` : '/app';
    case 'request.received': return '/app/request';
    case 'card.transaction': return '/app/card';
    case 'cashout.updated': return '/app/cashout';
    case 'deposit.credited': return '/app/activity';
    default: return '/app/activity';
  }
}

export function useNotifications() {
  const q = useApi<any>('/v1/notifications', { refreshInterval: 60_000 });
  const items = asList<Notif>(q.data);
  // API: { items, unreadCount }
  const unread = typeof q.data?.unreadCount === 'number' ? q.data.unreadCount : items.filter((n) => !n.readAt && !n.read).length;
  return { ...q, items, unread };
}

export function NotificationsBell() {
  const [open, setOpen] = useState(false);
  const { unread } = useNotifications();
  return (
    <>
      <button type="button" className="icon-btn relative" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`} onClick={() => setOpen(true)}>
        <IconBell size={19} />
        {unread > 0 && <span className="mono absolute -right-0.5 -top-0.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[var(--accent-b)] px-1 text-[10px] font-semibold text-[var(--ink)]">{unread > 9 ? '9+' : unread}</span>}
      </button>
      <NotificationsPanel open={open} onClose={() => setOpen(false)} />
    </>
  );
}

export function NotificationsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { items, loading, error, reload, unread } = useNotifications();
  const router = useRouter();
  const readAll = async () => {
    await api('/v1/notifications/read-all', { method: 'POST', body: {} }).catch(() => {});
    mutate('/v1/notifications');
  };
  return (
    <Sheet open={open} onClose={onClose} title="Notifications" variant="drawer">
      <div className="flex flex-col pb-4">
        {unread > 0 && <button type="button" className="mb-2 self-end text-[13px] text-[var(--muted)] hover:text-white" onClick={readAll}>Mark all as read</button>}
        {loading && <SkeletonRows n={5} />}
        {error && !loading && <ErrorState error={error} onRetry={reload} />}
        {!loading && !error && items.length === 0 && <EmptyState icon={<IconBell />} title="You're all caught up" body="Payments, claims, cash-outs and card activity will show up here." />}
        <ul className="flex flex-col">
          {items.map((n) => {
            const isUnread = !n.readAt && !n.read;
            return (
              <li key={n.id}>
                <button
                  type="button"
                  onClick={() => {
                    if (isUnread) api(`/v1/notifications/${encodeURIComponent(n.id)}/read`, { method: 'POST', body: {} }).then(() => reload()).catch(() => {});
                    const h = hrefFor(n); onClose(); if (h) router.push(h);
                  }}
                  className="flex w-full gap-3 rounded-xl px-2 py-3 text-left hover:bg-white/[.04]"
                >
                  <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', isUnread ? 'bg-[var(--accent-b)]' : 'bg-transparent')} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className={cx('block text-[15px]', isUnread ? 'font-semibold' : 'font-medium text-[var(--text-2)]')}>{n.title}</span>
                    {n.body && <span className="block text-[13px] text-[var(--muted)]">{n.body}</span>}
                    <span className="mt-0.5 block text-[12px] text-[var(--muted-2)]">{relTime(n.createdAt)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </Sheet>
  );
}
