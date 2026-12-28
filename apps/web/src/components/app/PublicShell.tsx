'use client';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { AFFILIATION_NOTE, COMPLIANCE_NOTE } from '@okxmoney/shared';
import { Logo } from '@/components/ui/Logo';
import { isPaperBuild } from '@/lib/hooks';
import { ToastProvider } from './primitives';
import './app.css';

/** Minimal chrome for public pages (sign-in, claim, pay, tip, links, requests, approvals). */
export function PublicShell({ children, narrow = true }: { children: ReactNode; narrow?: boolean }) {
  return (
    <ToastProvider>
      <div className="relative flex min-h-dvh flex-col overflow-hidden bg-[var(--bg)]">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[480px] glow-band opacity-60" aria-hidden />
        <header className="relative z-10 flex items-center justify-between px-5 pt-[calc(16px+env(safe-area-inset-top))] sm:px-8">
          <Link href="/" aria-label="Okxmoney home"><Logo size={28} withWordmark /></Link>
          {isPaperBuild() && <span className="chip !py-1 !text-[11px]"><span className="status-dot" /> Beta · test money</span>}
        </header>
        <main className={`relative z-10 mx-auto flex w-full flex-1 flex-col px-5 py-10 sm:px-6 ${narrow ? 'max-w-[460px]' : 'max-w-[960px]'}`}>{children}</main>
        <footer className="relative z-10 px-5 pb-[calc(20px+env(safe-area-inset-bottom))] text-center text-[12px] text-[var(--muted-2)]">{AFFILIATION_NOTE} {COMPLIANCE_NOTE}</footer>
      </div>
    </ToastProvider>
  );
}

/** Sign-in buttons used on the claim page and the sign-in page. */
export function oauthStartUrl(platform: string, redirect: string) {
  return `/sm-api/v1/auth/${platform}/start?redirect=${encodeURIComponent(redirect)}`;
}
