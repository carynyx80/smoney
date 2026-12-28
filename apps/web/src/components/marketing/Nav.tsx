'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Logo } from '@/components/ui/Logo';
import { EnterAppButton } from '@/components/intro/EnterAppButton';

export const NAV_LINKS = [
  { href: '/#how-it-works', label: 'How it works' },
  { href: '/#card', label: 'Card' },
  { href: '/#pricing', label: 'Pricing' },
  { href: '/#developers', label: 'Developers' },
  { href: '/airdrop', label: 'Airdrop' },
  { href: '/token', label: 'Token' },
  { href: '/#faq', label: 'FAQ' },
];

/** Floating centred pill nav (spec 4.1). Blur + hairline after 24px; full-screen sheet under 760px. */
export function Nav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    const mq = window.matchMedia('(min-width: 760px)');
    const onMq = () => { if (mq.matches) setOpen(false); };
    mq.addEventListener('change', onMq);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); mq.removeEventListener('change', onMq); };
  }, [open]);

  return (
    <>
      <header className="fixed inset-x-0 top-3 z-50 px-3" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <nav
          aria-label="Main"
          className="mx-auto flex h-[60px] max-w-[1100px] items-center justify-between gap-3 rounded-full border pl-4 pr-2 sm:pl-5"
          style={{
            borderColor: scrolled || open ? 'var(--line)' : 'transparent',
            background: scrolled || open ? 'rgba(14,13,11,0.72)' : 'transparent',
            backdropFilter: scrolled || open ? 'blur(14px)' : 'none',
            WebkitBackdropFilter: scrolled || open ? 'blur(14px)' : 'none',
            boxShadow: scrolled || open ? 'inset 0 1px 0 rgba(255,255,255,0.05)' : 'none',
            transition: 'background 250ms var(--ease), border-color 250ms var(--ease), backdrop-filter 250ms var(--ease)',
          }}
        >
          <Link href="/" aria-label="Okxmoney home" className="flex min-h-[44px] shrink-0 items-center rounded-full">
            <Logo size={28} />
          </Link>
          <ul className="hidden items-center gap-0.5 lg:flex">
            {NAV_LINKS.map((l) => (
              <li key={l.href}>
                <a href={l.href} className="whitespace-nowrap rounded-full px-3 py-2 text-[14px] font-medium text-[var(--muted)] transition-colors hover:text-white">
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
          <div className="flex shrink-0 items-center gap-2">
            <Link href="/signin" className="btn btn-ghost !hidden !h-10 !px-4 !text-[14px] sm:!inline-flex">Log in</Link>
            <EnterAppButton className="!h-10 !px-4 !text-[14px]" />
            <button
              type="button"
              className="icon-btn lg:!hidden"
              style={{ width: 44, height: 44 }}
              aria-label={open ? 'Close menu' : 'Open menu'}
              aria-expanded={open}
              aria-controls="mobile-menu"
              onClick={() => setOpen((v) => !v)}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 8h16M4 16h16" />}
              </svg>
            </button>
          </div>
        </nav>
      </header>
      {open && (
        <div id="mobile-menu" className="fixed inset-0 z-40 bg-black/95 backdrop-blur-xl lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="container-x flex h-full flex-col pb-10 pt-28">
            <ul className="flex flex-col">
              {NAV_LINKS.map((l) => (
                <li key={l.href} className="border-b border-[var(--line)]">
                  <a href={l.href} onClick={() => setOpen(false)} className="flex min-h-[60px] items-center justify-between text-[22px] font-semibold text-white">
                    {l.label}
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
                  </a>
                </li>
              ))}
            </ul>
            <div className="mt-auto flex flex-col gap-3">
              <Link href="/signin" className="btn btn-ghost btn-lg w-full" onClick={() => setOpen(false)}>Log in</Link>
              <EnterAppButton size="lg" className="w-full" />
            </div>
          </div>
        </div>
      )}
    </>
  );
}
