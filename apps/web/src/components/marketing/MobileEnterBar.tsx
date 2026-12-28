'use client';

import { useEffect, useState } from 'react';
import { EnterAppButton } from '@/components/intro/EnterAppButton';

/** Sticky bottom "Enter App" bar on mobile; appears after the hero scrolls out (spec 4.14). */
export function MobileEnterBar({ watchId = 'hero' }: { watchId?: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const el = document.getElementById(watchId);
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setShow(!e!.isIntersecting), { threshold: 0 });
    io.observe(el);
    return () => io.disconnect();
  }, [watchId]);
  return (
    <div
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--line)] bg-black/80 px-4 pt-3 backdrop-blur-xl md:hidden"
      style={{
        paddingBottom: 'calc(12px + env(safe-area-inset-bottom))',
        transform: show ? 'translateY(0)' : 'translateY(110%)',
        transition: 'transform 300ms var(--ease)',
      }}
      aria-hidden={!show}
      {...(!show ? { inert: true } : {})}
    >
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14px] font-semibold text-white">Pay anyone by their @</p>
          <p className="truncate text-[12px] text-[var(--muted)]">Free to join · 0% to Okxmoney users</p>
        </div>
        <EnterAppButton size="lg" className="shrink-0" />
      </div>
    </div>
  );
}
