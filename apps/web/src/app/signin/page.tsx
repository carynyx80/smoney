'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LOGIN_PLATFORMS, PLATFORM_LABEL } from '@smoney/shared';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { PublicShell, oauthStartUrl } from '@/components/app/PublicShell';
import { InlineError } from '@/components/app/primitives';
import { demoLogin, safeNext } from '@/components/app/session';
import { isPaperBuild } from '@/lib/hooks';

export default function SignInPage() {
  const router = useRouter();
  const [next, setNext] = useState('/app');
  const [handle, setHandle] = useState('');
  const [showHandle, setShowHandle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const paper = isPaperBuild();

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setNext(safeNext(p.get('next') ?? p.get('redirect')));
    if (p.get('error')) setErr(p.get('error') === 'access_denied' ? 'Sign-in was cancelled.' : "We couldn't sign you in. Please try again.");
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
          {LOGIN_PLATFORMS.map((p) => (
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
