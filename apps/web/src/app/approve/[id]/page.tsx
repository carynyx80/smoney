'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { quoteSend, formatUsd, type TierId } from '@okxmoney/shared';
import { SlideToSend } from '@/components/ui/SlideToSend';
import { PublicShell } from '@/components/app/PublicShell';
import { Avatar, EmptyState, ErrorState, InlineError, KV, Notice, Skeleton } from '@/components/app/primitives';
import { IconCheck } from '@/components/app/icons';
import { api, ApiError } from '@/lib/api';
import { mutate, useApi, useCountdown, useMe } from '@/lib/hooks';
import { asList, mmss, parseAmount, usd } from '@/lib/format';

export default function ApprovePage() {
  const { id } = useParams<{ id: string }>();
  const me = useMe();
  const q = useApi<any>(me.data ? '/v1/approvals' : null, { refreshInterval: 10_000 });
  const a = asList<any>(q.data, 'approvals').find((x) => x.id === id || x.checkoutId === id || x.approvalToken === id);
  const [done, setDone] = useState<'approved' | 'declined' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);
  const left = useCountdown(a?.expiresAt ?? a?.approvalExpiresAt ?? null);
  const unauth = me.error instanceof ApiError && me.error.status === 401;
  const amount = parseAmount(a?.amount ?? 0);
  const quote = quoteSend(amount, true, (me.data?.user.tier ?? 'FREE') as TierId);
  const fee = a?.fee !== undefined ? parseAmount(a.fee) : quote.fee;
  // API approval: { id (= checkout id), checkoutId, amount, fee: '0.00', currency, description, merchant: { handle, displayName, avatarUrl }, expiresAt, sandbox }
  const merchantName = a?.merchant?.displayName ?? a?.merchantName ?? 'Shop';

  const approve = async () => {
    setErr(null);
    try {
      await api(`/v1/approvals/${encodeURIComponent(a.id)}/approve`, { method: 'POST', body: {}, idempotent: true });
      mutate('/v1/me');
      mutate('/v1/activity');
      mutate('/v1/approvals');
      setTimeout(() => setDone('approved'), 600);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not approve');
      throw e;
    }
  };
  const decline = async () => {
    setDeclining(true);
    try {
      await api(`/v1/approvals/${encodeURIComponent(a.id)}/decline`, { method: 'POST', body: {} });
      mutate('/v1/approvals');
      setDone('declined');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not decline');
    } finally {
      setDeclining(false);
    }
  };

  return (
    <PublicShell>
      <div className="flex flex-1 flex-col justify-center">
        {(me.loading || (me.data && q.loading)) && <div className="card flex flex-col gap-4 p-8"><Skeleton className="h-12 w-12 !rounded-full" /><Skeleton className="h-10 w-1/2" /><Skeleton className="h-14" /></div>}
        {unauth && (
          <div className="card flex flex-col items-center gap-4 p-8 text-center">
            <h1 className="text-xl font-semibold">Sign in to approve this payment</h1>
            <Link href={`/signin?next=${encodeURIComponent(`/approve/${id}`)}`} className="btn btn-primary btn-lg w-full">Sign in</Link>
          </div>
        )}
        {me.error && !unauth && <div className="card"><ErrorState error={me.error} onRetry={me.reload} /></div>}
        {q.error && <div className="card"><ErrorState error={q.error} onRetry={q.reload} /></div>}
        {me.data && !q.loading && !q.error && !a && !done && (
          <div className="card"><EmptyState title="Nothing to approve" body="This request was already handled or has expired." action={<Link href="/app" className="btn btn-ghost">Open Okxmoney</Link>} /></div>
        )}
        {done && (
          <div className="card flex flex-col items-center gap-4 p-8 text-center">
            {done === 'approved' && <span className="sm-pop grid h-16 w-16 place-items-center rounded-full bg-[var(--success)] text-[var(--ink)]"><IconCheck size={30} /></span>}
            <h1 className="text-2xl font-semibold">{done === 'approved' ? `Paid ${merchantName}` : 'Declined'}</h1>
            <p className="text-[var(--muted)]">{done === 'approved' ? 'You can close this page. The shop has been told.' : "Nothing was charged."}</p>
            <Link href="/app" className="btn btn-ghost">Open Okxmoney</Link>
          </div>
        )}
        {a && !done && (
          <div className="card flex flex-col gap-5 p-6 sm:p-8">
            <p className="mono-label">Approve payment</p>
            <div className="flex items-center gap-3">
              <Avatar src={a.merchantAvatar ?? a.merchant?.avatarUrl} name={merchantName} size={48} />
              <div className="min-w-0"><p className="truncate text-lg font-semibold">{merchantName}</p>{a.description && <p className="truncate text-sm text-[var(--muted)]">{a.description}</p>}</div>
            </div>
            <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-2)] px-4 py-2">
              <KV k="Amount" v={formatUsd(amount)} />
              <KV k="Fee" v={formatUsd(fee)} />
              <div className="my-1 h-px bg-[var(--line)]" />
              <KV k="Total" v={formatUsd(amount + fee)} strong />
            </div>
            <p className="text-[13px] text-[var(--muted)]">Paying from <span className="mono text-white">@{me.data?.user.primaryHandle}</span> · balance <span className="mono">{usd(me.data?.balance)}</span>{left > 0 && <> · expires in <span className="mono">{mmss(left)}</span></>}</p>
            {amount + fee > parseAmount(me.data?.balance) && <Notice tone="warn">Not enough balance. <Link href="/app/add" className="underline">Add money</Link></Notice>}
            <InlineError>{err}</InlineError>
            <SlideToSend label={`Slide to pay ${formatUsd(amount + fee)}`} onConfirm={approve} disabled={left === 0 && !!(a.expiresAt ?? a.approvalExpiresAt)} successLabel="Paid" />
            <button type="button" className="text-sm text-[var(--muted)] hover:text-white" onClick={decline} disabled={declining}>{declining ? 'Declining…' : 'Decline'}</button>
          </div>
        )}
      </div>
    </PublicShell>
  );
}
