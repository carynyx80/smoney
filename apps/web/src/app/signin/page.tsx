'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { LOGIN_PLATFORMS, PLATFORM_LABEL } from '@okxmoney/shared';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { PublicShell, oauthStartUrl } from '@/components/app/PublicShell';
import { InlineError } from '@/components/app/primitives';
import { betaAuth, demoLogin, safeNext } from '@/components/app/session';
import { LaunchNote } from '@/components/marketing/LaunchNote';
import { isPaperBuild, useConfig } from '@/lib/hooks';

export default function SignInPage() {
  const router = useRouter();
  const [next, setNext] = useState('/app');
  const [handle, setHandle] = useState('');
  const [showHandle, setShowHandle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<'join' | 'login'>('join');
  const [passcode, setPasscode] = useState('');
  const cfg = useConfig();
  const features = cfg.data?.features;
  // Until /v1/config answers, fall back to the build flag; after that the API decides.
  const paper = features ? features.demoLogin : false;
  const beta = features ? Boolean(features.betaLogin) : isPaperBuild();
  const platforms = features ? LOGIN_PLATFORMS.filter((p) => features.signIn.includes(p)) : [];

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    setNext(safeNext(p.get('next') ?? p.get('redirect')));
    const e = p.get('error');
    if (e) setErr(e === 'access_denied' || e === 'cancelled' ? 'Sign-in was cancelled.' : e.endsWith('_unavailable') ? `Sign-in with ${PLATFORM_LABEL[e.replace(/_unavailable$/, '') as keyof typeof PLATFORM_LABEL] ?? 'that platform'} is not available yet.` : e === 'not_invited' ? 'This is a private test. That X account is not on the invite list yet.' : e === 'different_browser' ? 'That sign-in finished in a different browser. Start and finish it in the same one.' : "We couldn't sign you in. Please try again.");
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

  const submitBeta = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await betaAuth(mode, handle, passcode);
      router.replace(mode === 'join' ? '/app/airdrop' : next);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not sign you in');
      setBusy(false);
    }
  };

  if (beta) {
    return (
      <PublicShell>
        <div className="flex flex-1 flex-col justify-center">
          <p className="mono-label">Public beta · test money</p>
          <h1 className="mt-2 text-[34px] tracking-tight">{mode === 'join' ? 'Join the Okxmoney beta' : 'Welcome back'}</h1>
          <p className="mt-2 text-[var(--muted)]">{mode === 'join' ? 'Get $500 of test money, try every feature, and finish tasks to compete for the $10,000 airdrop.' : 'Log in with your beta username and passcode.'}</p>
          {platforms.length > 0 && (
            <div className="mt-6 flex flex-col gap-3">
              {platforms.map((p) => (
                <a key={p} href={oauthStartUrl(p, next)} className="btn btn-primary btn-lg w-full !gap-3" data-testid={`continue-${p}`}>
                  <PlatformIcon platform={p} size={18} className="text-[var(--ink)]" /> Continue with {PLATFORM_LABEL[p]}
                </a>
              ))}
              <p className="text-center text-xs text-[var(--muted-2)]">Proves the username is yours, so money sent to it reaches you. We never post for you.</p>
              <p className="text-center text-[13px] text-[var(--muted)]">or use a beta username</p>
            </div>
          )}
          <div className="mt-6 grid grid-cols-2 rounded-xl border border-[var(--line)] p-1" role="tablist">
            {(['join', 'login'] as const).map((m) => (
              <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setErr(null); }}
                className={`h-10 rounded-lg text-[14px] font-medium ${mode === m ? 'bg-[var(--surface-3)] text-[var(--text)]' : 'text-[var(--muted)]'}`}>{m === 'join' ? 'Create account' : 'Log in'}</button>
            ))}
          </div>
          <form onSubmit={submitBeta} className="mt-5 flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="beta-handle" className="text-[13px] font-medium">Username</label>
              <input id="beta-handle" className="input" placeholder="yourname" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" value={handle} onChange={(e) => setHandle(e.target.value)} required />
              {mode === 'join' && <p className="text-xs text-[var(--muted-2)]">3-24 letters, numbers, dots or underscores. Others pay you with it.</p>}
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="beta-pass" className="text-[13px] font-medium">Passcode</label>
              <input id="beta-pass" type="password" className="input" autoComplete={mode === 'join' ? 'new-password' : 'current-password'} minLength={6} value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
              {mode === 'join' && <p className="text-xs text-[var(--muted-2)]">At least 6 characters. You need it to log back in; we can&apos;t reset it during the beta.</p>}
            </div>
            <button type="submit" className="btn btn-primary btn-lg" disabled={busy}>{busy ? 'One moment…' : mode === 'join' ? 'Create beta account' : 'Log in'}</button>
          </form>
          <InlineError>{err}</InlineError>
          <p className="mt-6 text-xs text-[var(--muted-2)]">Beta balances are test money with no value. One account per person; duplicate accounts are removed from the airdrop.</p>
        </div>
      </PublicShell>
    );
  }

  return (
    <PublicShell>
      <div className="flex flex-1 flex-col justify-center">
        <h1 className="text-[32px] font-semibold tracking-tight">Sign in to Okxmoney</h1>
        <p className="mt-2 text-[var(--muted)]">Use the account people already know you by. No passwords.</p>
        <LaunchNote className="mt-5" />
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
                <input id="demo-handle" className="input mono" placeholder="jordanlee" autoCapitalize="none" autoCorrect="off" value={handle} onChange={(e) => setHandle(e.target.value)} />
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
