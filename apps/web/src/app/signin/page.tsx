'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LOGIN_PLATFORMS, PLATFORM_LABEL } from '@smoney/shared';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { PublicShell, oauthStartUrl } from '@/components/app/PublicShell';
import { InlineError } from '@/components/app/primitives';
import { demoLogin, safeNext } from '@/components/app/session';
import { isPaperBuild, useConfig } from '@/lib/hooks';

export default function SignInPage() {
  const router = useRouter();
  const [next, setNext] = useState('/app');
  const [handle, setHandle] = useState('');
  const [showHandle, setShowHandle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const cfg = useConfig();
  const features = cfg.data?.features;
  // Until /v1/config answers, fall back to the build flag; after that the API decides.
  const paper = features ? features.demoLogin : isPaperBuild();
  const platforms = features ? LOGIN_PLATFORMS.filter((p) => features.signIn.includes(p)) : isPaperBuild() ? LOGIN_PLATFORMS : [];

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setNext(safeNext(p.get('next') ?? p.get('redirect')));
    const e = p.get('error');
    if (e) setErr(e === 'access_denied' ? 'Sign-in was cancelled.' : e.endsWith('_unavailable') ? `Sign-in with ${PLATFORM_LABEL[e.replace(/_unavailable$/, '') as keyof typeof PLATFORM_LABEL] ?? 'that platform'} is not available yet.` : "We couldn't sign you in. Please try again.");
  }, []);

  const demo = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await demoLogin(handle || undefined);
      router.replace(next);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Demo login failed');
      setBusy(false);
    }
  };

  return (
    <PublicShell>
      <div className="flex flex-1 flex-col justify-center">
        <h1 className="text-[32px] font-semibold tracking-tight">Sign in to Smoney</h1>
        <p className="mt-2 text-[var(--muted)]">Use the account people already know you by. No passwords.</p>
        <div className="mt-8 flex flex-col gap-3">
          {cfg.loading && !features && !isPaperBuild() && <div className="h-14 animate-pulse rounded-2xl bg-[var(--surface-2)]" />}
          {features && platforms.length === 0 && !paper && (
            <p className="rounded-2xl border border-[var(--line)] bg-[var(--surface-2)] p-5 text-[15px] text-[var(--muted)]">Sign-in opens very soon. Check back shortly.</p>
          )}
          {platforms.map((p) => (
            <a key={p} href={oauthStartUrl(p, next)} className="btn btn-ghost btn-lg !h-14 !justify-start !gap-4 !rounded-2xl !px-5 text-[16px]">
              <PlatformIcon platform={p} size={22} />
              <span className="flex-1 text-left">Continue with {PLATFORM_LABEL[p]}</span>
              <span aria-hidden className="text-[var(--muted-2)]">→</span>
            </a>
          ))}
        </div>
        {paper && (
          <form onSubmit={demo} className="mt-8 flex flex-col gap-3 border-t border-[var(--line)] pt-6">
            <p className="text-sm text-[var(--muted)]">Paper mode: try everything with test money, no account needed.</p>
            {showHandle && (
              <div className="flex flex-col gap-1.5">
                <label htmlFor="demo-handle" className="text-[13px] font-medium">Log in as handle (optional)</label>
                <input id="demo-handle" className="input mono" placeholder="carynyx80" autoCapitalize="none" autoCorrect="off" value={handle} onChange={(e) => setHandle(e.target.value)} />
                <p className="text-xs text-[var(--muted-2)]">Leave empty for the demo account. Use a recipient&apos;s handle to claim a payment as them.</p>
              </div>
            )}
            <button type="submit" className="btn btn-primary btn-lg" disabled={busy} data-testid="demo-login">{busy ? 'Signing in…' : handle ? `Use demo login as @${handle.replace(/^@/, '')}` : 'Use demo login'}</button>
            {!showHandle && <button type="button" className="text-[13px] text-[var(--muted)] hover:text-white" onClick={() => setShowHandle(true)}>Log in as a different handle</button>}
          </form>
        )}
        <InlineError>{err}</InlineError>
        <p className="mt-8 text-xs text-[var(--muted-2)]">By continuing you agree to the Terms and Privacy Policy. We never post for you.</p>
      </div>
    </PublicShell>
  );
}
