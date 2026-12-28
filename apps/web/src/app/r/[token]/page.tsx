'use client';
import { useParams } from 'next/navigation';
import { PublicShell } from '@/components/app/PublicShell';
import { PublicPayCard } from '@/components/app/PublicPay';
import { ErrorState, Skeleton } from '@/components/app/primitives';
import { api, ApiError } from '@/lib/api';
import { useApi } from '@/lib/hooks';

export default function RequestLinkPage() {
  const { token } = useParams<{ token: string }>();
  const q = useApi<any>(`/v1/r/${encodeURIComponent(token)}`);
  const r = q.data?.request ?? q.data;
  const who = r?.requester ?? r?.from;
  const status = String(r?.status ?? 'PENDING').toUpperCase();
  const inactive = status === 'PAID' ? 'This request has been paid.' : status === 'DECLINED' ? 'This request was declined.' : status === 'CANCELLED' ? 'This request was cancelled.' : null;

  return (
    <PublicShell>
      <div className="flex flex-1 flex-col justify-center">
        {q.loading && <div className="card flex flex-col items-center gap-4 p-8"><Skeleton className="h-16 w-16 !rounded-full" /><Skeleton className="h-6 w-1/2" /><Skeleton className="h-11 w-full" /></div>}
        {q.error && <div className="card"><ErrorState error={q.error instanceof ApiError && q.error.status === 404 ? "This request doesn't exist." : q.error} onRetry={q.reload} title="Can't open this request" /></div>}
        {r && (
          <PublicPayCard
            payee={{ displayName: who?.displayName ?? 'Okxmoney user', handle: who?.primaryHandle ?? who?.handle ?? '', avatarUrl: who?.avatarUrl, platform: who?.platform }}
            title={`${who?.displayName ?? 'Someone'} is asking for money`}
            note={r.note}
            fixedAmount={String(r.amount)}
            inactiveReason={inactive}
            onPay={() => api(`/v1/requests/${encodeURIComponent(r.id)}/pay`, { method: 'POST', idempotent: true, body: {} })}
          />
        )}
      </div>
    </PublicShell>
  );
}
