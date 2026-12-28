'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { PLATFORM_LABEL, normalisePhone, type Platform } from '@okxmoney/shared';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { PublicShell, oauthStartUrl } from '@/components/app/PublicShell';
import { Avatar, ErrorState, InlineError, Notice, Skeleton } from '@/components/app/primitives';
import { IconCheck } from '@/components/app/icons';
import { demoLogin } from '@/components/app/session';
import { api, ApiError } from '@/lib/api';
import { isPaperBuild, useApi, useConfig, type Me } from '@/lib/hooks';
import { relTime, usd } from '@/lib/format';

// GET /v1/claims/:token. status: pending | claimed | refunded | cancelled | expired. needsOtp for WhatsApp.
interface ClaimView { senderName: string; senderHandle: string; senderAvatar?: string | null; amount: string; note?: string | null; platform: Platform; handle: string; status: string; expiresAt?: string; needsOtp?: boolean }

export default function ClaimPage() {
  const { token } = useParams<{ token: string }>();
  const q = useApi<ClaimView>(`/v1/claims/${encodeURIComponent(token)}`);
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState<string | null>(null);
  const [claimed, setClaimed] = useState<string | null>(null);
  const [demoHandle, setDemoHandle] = useState('');
  const cfg = useConfig();
  // Demo login only when the API allows it (never on the public beta).
  const paper = Boolean(cfg.data?.features.demoLogin) && isPaperBuild();
  const c = q.data;

  const loadMe = () => api<Me>('/v1/me').then(setMe).catch(() => setMe(null));
  useEffect(() => { loadMe(); }, []);

  const claim = async () => {
    setBusy(true);
    setErr(null);
    setMismatch(null);
    try {
      const r = await api<{ status: string; amount: string }>(`/v1/claims/${encodeURIComponent(token)}/claim`, { method: 'POST', body: {}, idempotent: true });
      setClaimed(r.amount ?? c?.amount ?? '0');
    } catch (e) {
      if (e instanceof ApiError && (e.status === 403 || /mismatch|identity/i.test(e.code))) setMismatch(e.message);
      else setErr(e instanceof Error ? e.message : 'Could not claim');
    } finally {
      setBusy(false);
    }
  };

  // Auto-claim after returning from OAuth (?auto=1)
  useEffect(() => {
    // WhatsApp claims confirm the number by code instead (see WhatsAppClaim).
    if (me && c && c.platform !== 'whatsapp' && c.status?.toLowerCase() === 'pending' && new URLSearchParams(window.location.search).get('auto') === '1' && !claimed && !busy && !mismatch) claim();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, c]);

  const demo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!demoHandle.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await demoLogin(demoHandle);
      await loadMe();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Demo login failed');
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => {
    await api('/v1/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    localStorage.removeItem('sm_access');
    setMe(null);
    setMismatch(null);
  };

  const returnTo = `/claim/${token}?auto=1`;
  const status = c?.status?.toLowerCase();
  const isWa = c?.platform === 'whatsapp';
  // A signed-in user who already linked a WhatsApp number can claim directly; otherwise confirm the number by code.
  const hasWa = !!me?.identities?.some((i) => i.platform === 'whatsapp');
  const needsCode = isWa && (!hasWa || !!mismatch);

  return (
    <PublicShell>
      <div className="flex flex-1 flex-col justify-center">
        {q.loading && <div className="card flex flex-col items-center gap-4 p-8"><Skeleton className="h-16 w-16 !rounded-full" /><Skeleton className="h-6 w-2/3" /><Skeleton className="h-12 w-1/2" /></div>}
        {q.error && <div className="card"><ErrorState error={q.error instanceof ApiError && q.error.status === 404 ? "This claim link doesn't exist or has been used." : q.error} onRetry={q.reload} title="Can't open this link" /></div>}
        {c && claimed && (
          <div className="card flex flex-col items-center gap-4 p-8 text-center">
            <span className="sm-pop grid h-16 w-16 place-items-center rounded-full bg-[var(--success)] text-[var(--ink)]"><IconCheck size={30} /></span>
            <h1 className="text-2xl font-semibold"><span className="mono">{usd(claimed)}</span> is yours</h1>
            <p className="text-[var(--muted)]">It&apos;s in your Okxmoney balance. Spend it with your card, send it on, or cash out to your bank.</p>
            <Link href="/app" className="btn btn-primary btn-lg w-full" data-testid="go-to-app">Open Okxmoney<span className="arrow" aria-hidden>→</span></Link>
          </div>
        )}
        {c && !claimed && (
          <div className="card flex flex-col items-center gap-5 p-6 text-center sm:p-8">
            <Avatar src={c.senderAvatar} name={c.senderName} size={72} />
            <div>
              <h1 className="text-[22px] font-semibold leading-snug">{c.senderName} sent you <span className="mono">{usd(c.amount)}</span></h1>
              <p className="mt-1 text-sm text-[var(--muted)]">from @{c.senderHandle} · to {PLATFORM_LABEL[c.platform] ?? c.platform} <span className="mono">{c.platform === 'whatsapp' ? c.handle : `@${c.handle}`}</span></p>
            </div>
            {status === 'claimed' && <Notice tone="success" className="w-full">This payment has already been claimed.</Notice>}
            {(status === 'refunded' || status === 'cancelled' || status === 'expired') && <Notice className="w-full">This payment is no longer available. It went back to the sender.</Notice>}
            {status === 'pending' && (
              <>
                {c.expiresAt && <p className="text-[13px] text-[var(--muted-2)]">Claim it {relTime(c.expiresAt).startsWith('in') ? `within ${relTime(c.expiresAt).slice(3)}` : 'soon'}. After that it goes back to {c.senderName}.</p>}
                {mismatch && !isWa && (
                  <Notice tone="error" className="w-full text-left">
                    This payment was sent to a different {PLATFORM_LABEL[c.platform]} account. You&apos;re signed in as <span className="mono">@{me?.user.primaryHandle}</span>. Sign in with the account it was sent to.
                    <button type="button" className="mt-2 block underline" onClick={signOut}>Sign out and switch account</button>
                  </Notice>
                )}
                {me === undefined && <Skeleton className="h-14 w-full" />}
                {me && !mismatch && !needsCode && (
                  <>
                    <p className="text-sm text-[var(--muted)]">Signed in as <span className="mono text-white">@{me.user.primaryHandle}</span></p>
                    <button type="button" className="btn btn-primary btn-lg w-full" onClick={claim} disabled={busy} data-testid="claim-button">{busy ? 'Claiming…' : `Claim ${usd(c.amount)}`}</button>
                  </>
                )}
                {me && needsCode && (
                  <>
                    <p className="text-sm text-[var(--muted)]">Signed in as <span className="mono text-white">@{me.user.primaryHandle}</span>. Confirm the WhatsApp number this was sent to.</p>
                    <WhatsAppClaim token={token} onClaimed={(a) => { setClaimed(a ?? c.amount); loadMe(); }} />
                  </>
                )}
                {me === null && isWa && (
                  <>
                    <p className="text-sm text-[var(--muted)]">Sign in (or create your free account), then confirm your WhatsApp number with a code.</p>
                    <Link href={`/signin?next=${encodeURIComponent(`/claim/${token}`)}`} className="btn btn-primary btn-lg w-full !gap-3"><PlatformIcon platform="whatsapp" size={20} className="text-[var(--ink)]" /> Sign in to claim</Link>
                  </>
                )}
                {me === null && c.platform !== 'whatsapp' && (
                  <a href={oauthStartUrl(c.platform, returnTo)} className="btn btn-primary btn-lg w-full !gap-3">
                    <PlatformIcon platform={c.platform} size={20} className="text-[var(--ink)]" /> Continue with {PLATFORM_LABEL[c.platform] ?? c.platform}
                  </a>
                )}
                {me === null && paper && (
                  <form onSubmit={demo} className="flex w-full flex-col gap-2 border-t border-[var(--line)] pt-4 text-left">
                    <label htmlFor="claim-demo" className="text-[13px] text-[var(--muted)]">{isWa ? 'Paper mode: demo login with any handle, then confirm the number' : `Paper mode: demo login as the ${PLATFORM_LABEL[c.platform]} handle this was sent to`}</label>
                    <div className="flex gap-2">
                      <input id="claim-demo" className="input mono" placeholder="their handle" autoCapitalize="none" value={demoHandle} onChange={(e) => setDemoHandle(e.target.value)} />
                      <button type="submit" className="btn btn-ghost shrink-0" disabled={busy || !demoHandle.trim()} data-testid="claim-demo-login">Log in</button>
                    </div>
                  </form>
                )}
                <p className="text-[12px] text-[var(--muted-2)]">Free to claim. Okxmoney checks that it&apos;s really you before releasing the money.</p>
              </>
            )}
            <InlineError>{err}</InlineError>
          </div>
        )}
      </div>
    </PublicShell>
  );
}

/**
 * POST /v1/claims/:token/otp/start { phone } — the number must be the one the payment was sent to.
 * POST /v1/claims/:token/otp/verify { code, phone } (signed in) — links the number and claims: { status, amount, paymentId }.
 */
function WhatsAppClaim({ token, onClaimed }: { token: string; onClaimed: (amount?: string) => void }) {
  const [stage, setStage] = useState<'phone' | 'code'>('phone');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [devCode, setDevCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const norm = normalisePhone(phone);
  const start = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!norm) { setErr('Include your country code, like +234 801 234 5678'); return; }
    setBusy(true);
    setErr(null);
    try {
      const r = await api<any>(`/v1/claims/${encodeURIComponent(token)}/otp/start`, { method: 'POST', body: { phone: norm } });
      setDevCode(r?.devCode ?? null);
      setStage('code');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not send code');
    } finally {
      setBusy(false);
    }
  };
  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4,10}$/.test(code)) { setErr('Enter the code we sent'); return; }
    setBusy(true);
    setErr(null);
    try {
      const r = await api<any>(`/v1/claims/${encodeURIComponent(token)}/otp/verify`, { method: 'POST', body: { code, phone: norm ?? undefined }, idempotent: true });
      onClaimed(r?.amount);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'That code did not work');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex w-full flex-col gap-3">
      {stage === 'phone' ? (
        <form onSubmit={start} className="flex flex-col gap-2 text-left">
          <label htmlFor="wa-phone" className="text-[13px] text-[var(--muted)]">Your WhatsApp number</label>
          <input id="wa-phone" className="input mono" type="tel" inputMode="tel" autoComplete="tel" placeholder="+234 801 234 5678" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <button type="submit" className="btn btn-primary btn-lg w-full !gap-3" disabled={busy}><PlatformIcon platform="whatsapp" size={20} className="text-[var(--ink)]" /> {busy ? 'Sending…' : 'Send me a code on WhatsApp'}</button>
        </form>
      ) : (
        <form onSubmit={verify} className="flex flex-col gap-2 text-left">
          <label htmlFor="otp" className="text-[13px] text-[var(--muted)]">Enter the code we sent to <span className="mono">{norm}</span></label>
          <input id="otp" className="input mono text-center text-xl tracking-[.4em]" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus />
          {devCode && <p className="text-center text-[12px] text-[var(--warning)]">Beta code: <span className="mono">{devCode}</span></p>}
          <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>{busy ? 'Checking…' : 'Verify and claim'}</button>
          <button type="button" className="text-[13px] text-[var(--muted)]" onClick={() => start()} disabled={busy}>Send a new code</button>
          <button type="button" className="text-[13px] text-[var(--muted)]" onClick={() => { setStage('phone'); setCode(''); }} disabled={busy}>Use a different number</button>
        </form>
      )}
      <InlineError>{err}</InlineError>
    </div>
  );
}
