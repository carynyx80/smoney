'use client';
import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { PublicShell } from '@/components/app/PublicShell';
import { Avatar, ErrorState, InlineError, Notice, Skeleton, Spinner } from '@/components/app/primitives';
import { IconCheck, IconPhone } from '@/components/app/icons';
import { api, ApiError } from '@/lib/api';
import { useApi, useCountdown } from '@/lib/hooks';
import { mmss, usd } from '@/lib/format';

function safeUrl(u?: string | null): string | null {
  if (!u) return null;
  try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null; } catch { return null; }
}

export default function HostedCheckoutPage() {
  const { id } = useParams<{ id: string }>();
  const [polling, setPolling] = useState(false);
  const q = useApi<any>(`/v1/checkouts/${encodeURIComponent(id)}`, { refreshInterval: polling ? 2000 : undefined });
  const c = q.data;
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [approval, setApproval] = useState<any>(null);
  const status = String(c?.status ?? '').toUpperCase();
  // identify -> { status: 'awaiting_approval', approvalExpiresAt, payer: { handle (masked), avatarUrl } }
  const left = useCountdown(approval?.approvalExpiresAt ?? c?.approvalExpiresAt ?? null);
  const merchant = c?.merchant ?? { displayName: c?.merchantName, handle: c?.merchantHandle, avatarUrl: c?.merchantAvatar };
  const success = safeUrl(c?.successUrl);
  const cancel = safeUrl(c?.cancelUrl);

  useEffect(() => { if (status === 'AWAITING_APPROVAL') setPolling(true); }, [status]);
  useEffect(() => {
    if (status === 'PAID') {
      setPolling(false);
      if (success) { const t = setTimeout(() => { window.location.href = success; }, 2200); return () => clearTimeout(t); }
    }
    if (status === 'EXPIRED' || status === 'CANCELLED') setPolling(false);
  }, [status, success]);
  useEffect(() => { if (approval && left === 0 && status !== 'PAID') { setApproval(null); setPolling(false); setErr('The approval timed out. Try again.'); } }, [left, approval, status]);

  const identify = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = username.trim().replace(/^@/, '');
    if (!u) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<any>(`/v1/checkouts/${encodeURIComponent(id)}/identify`, { method: 'POST', body: { username: u } });
      setApproval(r);
      setPolling(true);
      q.reload();
    } catch (e2) {
      setErr(e2 instanceof ApiError && e2.status === 404 ? `We couldn't find @${u} on Okxmoney. Check the spelling, or sign up first.` : e2 instanceof Error ? e2.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const waiting = !!approval || status === 'AWAITING_APPROVAL';

  return (
    <PublicShell>
      <div className="flex flex-1 flex-col justify-center">
        {q.loading && <div className="card flex flex-col gap-4 p-8"><Skeleton className="h-12 w-12 !rounded-full" /><Skeleton className="h-8 w-1/2" /><Skeleton className="h-12" /></div>}
        {q.error && <div className="card"><ErrorState error={q.error} onRetry={q.reload} title="This checkout isn't available" /></div>}
        {c && (
          <div className="card flex flex-col gap-5 p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <Avatar src={merchant?.avatarUrl} name={merchant?.displayName ?? 'Shop'} size={44} />
              <div className="min-w-0"><p className="truncate font-semibold">{merchant?.displayName ?? 'Shop'}</p>{merchant?.handle && <p className="mono text-[13px] text-[var(--muted)]">@{merchant.handle}</p>}</div>
            </div>
            <div>
              <p className="text-sm text-[var(--muted)]">{c.description}</p>
              <p className="mono display mt-1 text-[44px] font-medium tabular-nums">{usd(c.amount)}</p>
            </div>

            {status === 'PAID' ? (
              <div className="flex flex-col items-center gap-3 py-2 text-center">
                <span className="sm-pop grid h-14 w-14 place-items-center rounded-full bg-[var(--success)] text-[var(--ink)]"><IconCheck size={26} /></span>
                <p className="text-lg font-semibold">Paid. Thank you!</p>
                {success && <p className="text-sm text-[var(--muted)]">Taking you back to {merchant?.displayName ?? 'the shop'}…</p>}
              </div>
            ) : status === 'EXPIRED' || status === 'CANCELLED' ? (
              <Notice>This checkout has {status === 'EXPIRED' ? 'expired' : 'been cancelled'}.</Notice>
            ) : waiting ? (
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-[var(--line)] bg-[var(--surface-2)] p-6 text-center" aria-live="polite">
                <span className="grid h-12 w-12 place-items-center rounded-full border border-[rgba(var(--accent-b-rgb),.4)] text-[var(--accent-b)]"><IconPhone size={22} /></span>
                <p className="text-lg font-semibold">Approve in your Okxmoney app</p>
                <p className="text-sm text-[var(--muted)]">We sent a request to {approval?.payer?.handle ? <span className="mono">@{approval.payer.handle}</span> : 'your account'}. Open Okxmoney and slide to pay.</p>
                <p className="flex items-center gap-2 text-[13px] text-[var(--muted-2)]"><Spinner size={12} /> Waiting · <span className="mono">{mmss(left)}</span></p>
                {/* The approval id is the checkout id. */}
                <a className="text-[13px] underline" href={`/approve/${encodeURIComponent(id)}`} target="_blank" rel="noopener noreferrer">No notification? Approve on the web</a>
                <button type="button" className="text-[13px] text-[var(--muted)] hover:text-white" onClick={() => { setApproval(null); setPolling(false); }}>Use a different username</button>
              </div>
            ) : (
              <form onSubmit={identify} className="flex flex-col gap-3">
                <label htmlFor="payer" className="text-[13px] font-medium">Your Okxmoney username</label>
                <div className="relative">
                  <span className="mono pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--muted-2)]">@</span>
                  <input id="payer" className="input mono !h-14 !pl-9 !text-[17px]" placeholder="yourname" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
                </div>
                <InlineError>{err}</InlineError>
                <button type="submit" className="btn btn-primary btn-lg" disabled={busy || !username.trim()}>{busy ? 'Finding you…' : `Pay ${usd(c.amount)} with Okxmoney`}</button>
                <p className="text-center text-[12px] text-[var(--muted-2)]">No card details. You approve in your app.</p>
              </form>
            )}
            {cancel && status !== 'PAID' && <a href={cancel} className="text-center text-[13px] text-[var(--muted)] hover:text-white">Cancel and go back</a>}
          </div>
        )}
      </div>
    </PublicShell>
  );
}
