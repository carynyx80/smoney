'use client';
import { useParams } from 'next/navigation';
import { PublicShell } from '@/components/app/PublicShell';
import { PublicPayCard } from '@/components/app/PublicPay';
import { ErrorState, Skeleton } from '@/components/app/primitives';
import { api, ApiError } from '@/lib/api';
import { useApi } from '@/lib/hooks';

export default function TipPage() {
  const { handle } = useParams<{ handle: string }>();
  const h = decodeURIComponent(handle).replace(/^@/, '').toLowerCase();
  const q = useApi<any>(`/v1/tip/${encodeURIComponent(h)}`);
  const d = q.data;
  const user = d?.user ?? d;
  const link = d?.link;
  const suggested: string[] = (link?.suggestedAmounts?.length ? link.suggestedAmounts : d?.suggestedAmounts?.length ? d.suggestedAmounts : ['3', '5', '10', '20']).map(String);

  const pay = (amount: string, note: string) => {
    if (link?.slug) return api(`/v1/links/${encodeURIComponent(link.slug)}/pay`, { method: 'POST', idempotent: true, body: { amount, note: note || undefined } });
    return api('/v1/payments', { method: 'POST', idempotent: true, body: { to: { platform: 'smoney', handle: h }, amount, currency: 'USDC', note: note || 'Tip' } });
  };

  return (
    <PublicShell>
      <div className="flex flex-1 flex-col justify-center">
        {q.loading && <div className="card flex flex-col items-center gap-4 p-8"><Skeleton className="h-16 w-16 !rounded-full" /><Skeleton className="h-6 w-1/2" /><Skeleton className="h-11 w-full" /></div>}
        {q.error && <div className="card"><ErrorState error={q.error instanceof ApiError && q.error.status === 404 ? `@${h} isn't on Smoney yet.` : q.error} onRetry={q.reload} title="Can't open this page" /></div>}
        {d && (
          <PublicPayCard
            payee={{ displayName: user?.displayName ?? h, handle: user?.primaryHandle ?? user?.handle ?? h, avatarUrl: user?.avatarUrl, platform: user?.platform }}
            title={`Tip ${user?.displayName ?? '@' + h}`}
            note={link?.note ?? d?.note}
            suggested={suggested}
            onPay={pay}
            payLabel="Tip"
          />
        )}
      </div>
    </PublicShell>
  );
}
