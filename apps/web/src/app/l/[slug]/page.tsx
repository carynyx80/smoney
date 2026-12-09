'use client';
import { useParams } from 'next/navigation';
import { PublicShell } from '@/components/app/PublicShell';
import { PublicPayCard } from '@/components/app/PublicPay';
import { ErrorState, Skeleton } from '@/components/app/primitives';
import { api, ApiError } from '@/lib/api';
import { useApi } from '@/lib/hooks';

export default function PaymentLinkPage() {
  const { slug } = useParams<{ slug: string }>();
  const q = useApi<any>(`/v1/links/${encodeURIComponent(slug)}`);
  const d = q.data;
  const l = d?.link ?? d;
  const owner = d?.user ?? d?.owner ?? l?.user;
  const expired = l?.expiresAt && new Date(l.expiresAt).getTime() < Date.now();
  const inactive = l && (l.active === false ? 'This link has been turned off.' : expired ? 'This link has expired.' : null);

  return (
    <PublicShell>
      <div className="flex flex-1 flex-col justify-center">
        {q.loading && <div className="card flex flex-col items-center gap-4 p-8"><Skeleton className="h-16 w-16 !rounded-full" /><Skeleton className="h-6 w-1/2" /><Skeleton className="h-11 w-full" /></div>}
        {q.error && <div className="card"><ErrorState error={q.error instanceof ApiError && q.error.status === 404 ? "This link doesn't exist." : q.error} onRetry={q.reload} title="Can't open this link" /></div>}
        {l && (
          <PublicPayCard
            payee={{ displayName: owner?.displayName ?? 'Smoney user', handle: owner?.primaryHandle ?? owner?.handle ?? '', avatarUrl: owner?.avatarUrl }}
            title={l.type === 'TIP' ? `Tip ${owner?.displayName ?? ''}`.trim() : `Pay ${owner?.displayName ?? ''}`.trim()}
            note={l.note}
            fixedAmount={l.type === 'FIXED' ? String(l.amount) : null}
            suggested={(l.suggestedAmounts ?? []).map(String)}
            inactiveReason={inactive}
            onPay={(amount, note) => api(`/v1/links/${encodeURIComponent(slug)}/pay`, { method: 'POST', idempotent: true, body: { amount, note: note || undefined } })}
          />
        )}
      </div>
    </PublicShell>
  );
}
