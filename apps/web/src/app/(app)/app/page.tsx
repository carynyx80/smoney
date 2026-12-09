'use client';
import { useState } from 'react';
import Link from 'next/link';
import { CountUp } from '@/components/ui/CountUp';
import { VirtualCard } from '@/components/ui/VirtualCard';
import { useShell } from '@/components/app/AppShell';
import { ActivityDrawer, ActivityRow, type ActivityItem } from '@/components/app/Activity';
import { Card, EmptyState, ErrorState, SectionTitle, Skeleton, SkeletonRows } from '@/components/app/primitives';
import { IconActivity, IconBank, IconChevron, IconPlus, IconSend, IconCard, IconShield, IconRequest, IconGift } from '@/components/app/icons';
import { kycLevel, useApi } from '@/lib/hooks';
import { amountNumber, asList, usd } from '@/lib/format';

export default function HomePage() {
  const { me } = useShell();
  const activity = useApi<any>('/v1/activity?limit=5');
  const card = useApi<any>('/v1/card');
  const beta = useApi<{ points: number; maxPoints: number; eligible: boolean; missing?: string[]; tasks: { id: string; title: string; points: number; href: string; done: boolean }[] }>(me.paperMode ? '/v1/beta/tasks' : null);
  const board = useApi<{ you: { rank: number } | null }>(me.paperMode ? '/v1/beta/leaderboard' : null);
  const requests = useApi<any>('/v1/requests');
  const approvals = useApi<any>('/v1/approvals');
  const [open, setOpen] = useState<ActivityItem | null>(null);

  const items = asList<ActivityItem>(activity.data).slice(0, 5);
  const incoming = (requests.data?.incoming ? asList<any>(requests.data.incoming) : asList<any>(requests.data).filter((r) => r.direction === 'incoming')).filter((r) => (r.status ?? 'PENDING').toUpperCase() === 'PENDING');
  const pendingApprovals = asList<any>(approvals.data).filter((a) => !a.status || /pending|awaiting/i.test(a.status));
  const pendingClaims = items.filter((i) => i.kind === 'sent' && i.status === 'pending');
  const kyc = kycLevel(me);
  const c = card.data?.card;
  // No card yet and the 'Get your card' prompt is already shown above: skip the big placeholder.
  const showCard = !!c || card.loading || kyc !== 'NONE';

  const attention: { key: string; href: string; title: string; body: string; icon: React.ReactNode }[] = [];
  for (const a of pendingApprovals.slice(0, 3)) attention.push({ key: `ap-${a.id}`, href: `/approve/${a.id}`, title: `Approve ${usd(a.amount)} to ${a.merchant?.displayName ?? a.merchantName ?? 'a shop'}`, body: a.description ?? 'Checkout waiting for you', icon: <IconShield size={18} /> });
  if (incoming.length) attention.push({ key: 'req', href: '/app/request', title: `${incoming.length} payment request${incoming.length > 1 ? 's' : ''}`, body: incoming[0]?.requester?.handle ? `From @${incoming[0].requester.handle}` : 'Waiting for you', icon: <IconRequest size={18} /> });
  if (pendingClaims.length) attention.push({ key: 'claims', href: '/app/activity?filter=sent', title: `${pendingClaims.length} payment${pendingClaims.length > 1 ? 's' : ''} not claimed yet`, body: 'Share the claim link to remind them', icon: <IconSend size={18} /> });
  if (kyc === 'NONE') attention.push({ key: 'kyc', href: '/app/card', title: 'Get your card', body: me.paperMode ? 'Try the virtual Mastercard with test money' : '2-minute ID check unlocks your virtual Mastercard', icon: <IconCard size={18} /> });

  return (
    <div className="flex flex-col gap-6">
      <section className="card two-corner-glow overflow-hidden p-6 sm:p-8" aria-label="Balance">
        <p className="mono-label">Balance</p>
        <p className="mono display mt-2 text-[44px] font-medium leading-none tabular-nums sm:text-[64px]" aria-live="polite">
          <CountUp value={amountNumber(me.balance)} prefix="$" decimals={2} />
        </p>
        <p className="mt-2 text-sm text-[var(--muted)]">USD, ready to send, spend or cash out</p>
        <div className="mt-6 grid grid-cols-3 gap-2 sm:flex sm:gap-3">
          <Link href="/app/add" className="btn btn-ghost !gap-2 !px-3 sm:!px-5"><IconPlus size={18} /> <span>Add<span className="hidden sm:inline"> money</span></span></Link>
          <Link href="/app/send" className="btn btn-primary !gap-2 !px-3 sm:!px-5"><IconSend size={18} /> Send</Link>
          <Link href="/app/cashout" className="btn btn-ghost !gap-2 !px-3 sm:!px-5"><IconBank size={18} /> Cash out</Link>
        </div>
      </section>

      {beta.data && (() => {
        const b = beta.data;
        const next = b.tasks.find((t) => !t.done);
        const rank = board.data?.you?.rank;
        return (
          <Link href="/app/airdrop" className="card card-hover flex min-w-0 flex-col gap-4 p-5 sm:flex-row sm:items-center sm:gap-6" aria-label="Beta airdrop progress">
            <span className="flex min-w-0 flex-1 items-center gap-4">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-[rgba(var(--accent-a-rgb),.4)] text-[var(--accent-a)]"><IconGift size={20} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">$10,000 airdrop{rank ? ` · you're #${rank}` : ''}</span>
                <span className="block truncate text-[13px] text-[var(--muted)]">{next ? `Next: ${next.title} (+${next.points})` : b.eligible ? 'All tasks done. Keep posting for bonus points.' : 'Finish the required tasks to be eligible.'}</span>
              </span>
            </span>
            <span className="flex items-center gap-3 sm:w-[220px]">
              <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--surface-4)]"><span className="block h-full rounded-full bg-[var(--accent-a)]" style={{ width: `${Math.min(100, (b.points / b.maxPoints) * 100)}%` }} /></span>
              <span className="mono shrink-0 text-[13px] text-[var(--muted)]">{b.points}/{b.maxPoints}</span>
              <IconChevron size={16} className="text-[var(--muted-2)]" />
            </span>
          </Link>
        );
      })()}

      {attention.length > 0 && (
        <section aria-label="Needs your attention">
          <SectionTitle>Needs your attention</SectionTitle>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {attention.map((a) => (
              <Link key={a.key} href={a.href} className="card card-hover flex min-w-0 items-center gap-3 p-4">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[rgba(var(--accent-b-rgb),.35)] text-[var(--accent-b)]">{a.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">{a.title}</span>
                  <span className="block truncate text-[13px] text-[var(--muted)]">{a.body}</span>
                </span>
                <IconChevron size={16} className="text-[var(--muted-2)]" />
              </Link>
            ))}
          </div>
        </section>
      )}

      <div className={`grid grid-cols-1 gap-6 ${showCard ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]' : ''}`}>
        {showCard && <section aria-label="Your card" className="min-w-0">
          <SectionTitle action={<Link href="/app/card" className="text-[13px] text-[var(--muted)] hover:text-white">Manage</Link>}>Card</SectionTitle>
          {card.loading ? (
            <Skeleton className="aspect-[1.586] w-full !rounded-[20px]" />
          ) : card.error ? (
            <Card><ErrorState error={card.error} onRetry={card.reload} /></Card>
          ) : c ? (
            <Link href="/app/card" className="block" aria-label="Open card"><VirtualCard last4={c.last4} holder={me.user.displayName} frozen={c.frozen ?? String(c.status).toLowerCase() === 'frozen'} /></Link>
          ) : (
            <Link href="/app/card" className="card card-hover glow-band flex aspect-[1.586] flex-col justify-end gap-2 p-6">
              <IconCard size={28} />
              <span className="text-xl font-semibold">Get my card</span>
              <span className="text-sm text-[var(--muted)]">A virtual Mastercard that spends your balance. Add it to Apple Pay or Google Pay.</span>
            </Link>
          )}
        </section>}

        <section aria-label="Recent activity" className="min-w-0">
          <SectionTitle action={<Link href="/app/activity" className="text-[13px] text-[var(--muted)] hover:text-white">See all</Link>}>Recent activity</SectionTitle>
          <Card pad={false} className="p-2">
            {activity.loading && <div className="p-3"><SkeletonRows n={5} /></div>}
            {activity.error && !activity.loading && <ErrorState error={activity.error} onRetry={activity.reload} />}
            {!activity.loading && !activity.error && items.length === 0 && (
              <EmptyState icon={<IconActivity />} title="Nothing here yet" body="Send money to anyone by their username, or add money to get started." action={<Link href="/app/send" className="btn btn-primary !h-10">Send money</Link>} />
            )}
            {items.map((i) => <ActivityRow key={i.id} item={i} onOpen={setOpen} />)}
          </Card>
        </section>
      </div>
      <ActivityDrawer item={open} onClose={() => setOpen(null)} />
    </div>
  );
}
