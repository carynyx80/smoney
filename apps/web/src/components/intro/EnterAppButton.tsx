'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { EnterAppIntro, SEEN_KEY } from './EnterAppIntro';

/** Resolve where "Enter App" lands: /app when signed in, else /signin. */
export async function resolveEnterDestination(): Promise<'/app' | '/signin'> {
  const timeout = (ms: number) => {
    const c = new AbortController();
    setTimeout(() => c.abort(), ms);
    return c.signal;
  };
  try {
    const r = await fetch('/sm-api/v1/me', { credentials: 'include', signal: timeout(4000) });
    if (r.ok) return '/app';
  } catch { /* fall through */ }
  try {
    const tok = localStorage.getItem('sm_access');
    if (tok) {
      const r = await fetch('/sm-api/v1/me', { credentials: 'include', headers: { authorization: `Bearer ${tok}` }, signal: timeout(4000) });
      if (r.ok) return '/app';
    }
  } catch { /* fall through */ }
  return '/signin';
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface EnterAppButtonProps {
  className?: string;
  size?: 'md' | 'lg';
  children?: ReactNode;
  /** visual style; defaults to the white primary pill */
  variant?: 'primary' | 'ghost';
}

/** White "Enter App" pill. Plays the cinematic intro once per session, then routes. */
export function EnterAppButton({ className, size = 'md', children, variant = 'primary' }: EnterAppButtonProps) {
  const router = useRouter();
  const [phase, setPhase] = useState<'idle' | 'intro' | 'routing'>('idle');
  const destRef = useRef<Promise<'/app' | '/signin'> | null>(null);
  const audioRef = useRef<AudioContext | null>(null);
  const playedRef = useRef(false);

  useEffect(() => {
    router.prefetch('/app');
    router.prefetch('/signin');
  }, [router]);

  // Safety: never leave a black cover up if navigation stalls.
  useEffect(() => {
    if (phase !== 'routing') return;
    const id = setTimeout(() => setPhase('idle'), 8000);
    return () => clearTimeout(id);
  }, [phase]);

  const go = async () => {
    setPhase('routing');
    const dest = await (destRef.current ?? resolveEnterDestination());
    router.push(dest);
  };

  const onClick = () => {
    if (phase !== 'idle') return;
    destRef.current = resolveEnterDestination();
    let seen = false;
    try { seen = sessionStorage.getItem(SEEN_KEY) === '1'; } catch { /* noop */ }
    if (seen || prefersReducedMotion()) {
      void go();
      return;
    }
    // Create audio inside the user gesture (autoplay rule).
    try {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      audioRef.current = Ctor ? new Ctor() : null;
    } catch { audioRef.current = null; }
    playedRef.current = true;
    setPhase('intro');
  };

  const cls = `btn ${variant === 'primary' ? 'btn-primary' : 'btn-ghost'} ${size === 'lg' ? 'btn-lg' : ''} ${className ?? ''}`;

  return (
    <>
      <button type="button" onClick={onClick} className={cls} aria-busy={phase !== 'idle' || undefined}>
        {children ?? (
          <>
            <span>Enter App</span>
            <svg className="arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </>
        )}
      </button>
      {phase === 'intro' && <EnterAppIntro audio={audioRef.current} onDone={() => void go()} />}
      {phase === 'routing' && typeof document !== 'undefined' && playedRef.current &&
        createPortal(<div aria-hidden="true" className="fixed inset-0 z-[999] bg-black" />, document.body)}
    </>
  );
}

export default EnterAppButton;
