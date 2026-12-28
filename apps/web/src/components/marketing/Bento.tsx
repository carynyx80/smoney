'use client';

import { useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { VirtualCard } from '@/components/ui/VirtualCard';
import { Stagger, StaggerItem } from '@/components/ui/Reveal';
import { SectionHeading } from './SectionHeading';
import { SpotlightCard } from './SpotlightCard';
import type { Platform } from '@okxmoney/shared';

const av = (seed: string) => `https://api.dicebear.com/9.x/glass/svg?seed=${seed}`;

function useCycle(ms: number, n: number) {
  const reduced = useReducedMotion();
  const [i, setI] = useState(0);
  useEffect(() => {
    if (reduced) return;
    const id = setInterval(() => setI((v) => (v + 1) % n), ms);
    return () => clearInterval(id);
  }, [ms, n, reduced]);
  return i;
}

function Tile({ title, line, children, className }: { title: string; line: string; children: React.ReactNode; className?: string }) {
  return (
    <StaggerItem className={`min-w-0 ${className ?? ''}`}>
      <SpotlightCard as="article" className="flex h-full flex-col overflow-hidden p-5 sm:p-7">
        <div aria-hidden="true" className="relative mb-6 flex min-h-[200px] flex-1 items-center justify-center rounded-[14px] border border-[var(--line)] bg-black/40 p-4">
          {children}
        </div>
        <h3 className="text-[20px] font-semibold text-white sm:text-[22px]">{title}</h3>
        <p className="mt-2 text-[15px] leading-[1.55] text-[var(--muted)]">{line}</p>
      </SpotlightCard>
    </StaggerItem>
  );
}

function LookupMock() {
  const rows: { p: Platform; name: string; f: string }[] = [
    { p: 'x', name: 'Maria Lopez', f: '24.1K' },
    { p: 'tiktok', name: 'maria.lopez', f: '8.7K' },
    { p: 'github', name: 'mlopez', f: '312' },
  ];
  return (
    <div className="w-full max-w-[360px]">
      <div className="mono mb-3 flex h-10 items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3 text-[13px] text-white">
        <span className="text-[var(--muted)]">@</span>maria.lopez<span className="caret" />
      </div>
      <ul className="flex flex-col gap-2">
        {rows.map((r, i) => (
          <li key={r.p} className="flex items-center gap-3 rounded-xl border bg-[var(--surface-2)] p-2.5" style={{ borderColor: i === 0 ? 'rgba(200,162,107,0.6)' : 'var(--line)' }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={av(`${r.p}-maria`)} alt="" width={32} height={32} className="h-8 w-8 rounded-full bg-[var(--surface-4)]" loading="lazy" />
            <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white">{r.name}</span>
            <span className="mono text-[12px] text-[var(--muted-2)]">{r.f}</span>
            <PlatformIcon platform={r.p} size={14} className="text-[var(--muted)]" />
          </li>
        ))}
      </ul>
    </div>
  );
}

function WalletsMock() {
  const i = useCycle(2200, 2);
  return (
    <div className="flex w-full flex-col items-center gap-5">
      <div className="flex items-center gap-4">
        {(['applepay', 'googlepay'] as const).map((w, k) => (
          <div key={w} className="relative grid h-20 w-20 place-items-center rounded-2xl border bg-[var(--surface-2)] text-white" style={{ borderColor: i === k ? 'rgba(141,181,150,0.5)' : 'var(--line)', transition: 'border-color 300ms' }}>
            {i === k && <span className="tap-ring absolute inset-0 rounded-2xl border border-[var(--accent-b)]" />}
            <PlatformIcon platform={w} size={30} />
          </div>
        ))}
      </div>
      <AnimatePresence mode="wait">
        <motion.div key={i} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }} className="chip">
          <span className="status-dot" /> <span className="mono">+$50.00</span> added with {i === 0 ? 'Apple Pay' : 'Google Pay'}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function ClaimMock() {
  return (
    <div className="w-full max-w-[260px] rounded-2xl border border-[var(--line)] bg-[var(--surface-1)] p-4 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={av('x-tunde')} alt="" width={40} height={40} className="mx-auto h-10 w-10 rounded-full bg-[var(--surface-4)]" loading="lazy" />
      <p className="mt-3 text-[12px] text-[var(--muted)]">@tunde sent you</p>
      <p className="mono mt-1 text-[28px] font-medium text-white">$25.00</p>
      <p className="mt-1 text-[11px] text-[var(--muted-2)]">You received $25. Claim within 30 days.</p>
      <div className="btn btn-primary mt-4 !h-10 w-full !gap-2 !text-[13px]">
        <PlatformIcon platform="x" size={14} /> Continue with X
      </div>
    </div>
  );
}

function FreezeMock() {
  const i = useCycle(2600, 2);
  const frozen = i === 1;
  return (
    <div className="flex w-full max-w-[280px] flex-col items-center gap-4">
      <VirtualCard last4="4821" frozen={frozen} />
      <div className="flex w-full items-center justify-between">
        <span className="chip" style={frozen ? { borderColor: 'rgba(217,178,95,.35)', background: 'rgba(217,178,95,.08)' } : undefined}>
          <span className="status-dot" style={frozen ? { background: 'var(--warning)', boxShadow: '0 0 0 3px rgba(217,178,95,.22)' } : undefined} />
          {frozen ? 'Frozen' : 'Active'}
        </span>
        <span className="relative h-7 w-12 rounded-full border border-[var(--line-strong)]" style={{ background: frozen ? 'rgba(200,162,107,.5)' : 'var(--surface-3)', transition: 'background 300ms' }}>
          <span className="absolute top-0.5 h-[22px] w-[22px] rounded-full bg-white" style={{ left: frozen ? 22 : 2, transition: 'left 300ms var(--ease)' }} />
        </span>
      </div>
    </div>
  );
}

const TX = [
  { t: 'Add money', s: 'Apple Pay', a: '+$250.00', pos: true },
  { t: 'Coffee', s: 'Card · Corner Café', a: '−$4.80', pos: false },
  { t: '@ada', s: 'Sent', a: '−$18.00', pos: false },
  { t: '@kofi', s: 'Received', a: '+$40.00', pos: true },
];

function BalanceMock() {
  const i = useCycle(2400, TX.length);
  const rows = [0, 1, 2].map((k) => TX[(i + k) % TX.length]!);
  return (
    <div className="w-full max-w-[300px]">
      <p className="mono-label">Balance</p>
      <p className="mono mt-1 text-[30px] font-medium text-white">$1,284.20</p>
      <ul className="mt-3 flex flex-col gap-1.5">
        <AnimatePresence initial={false} mode="popLayout">
          {rows.map((r) => (
            <motion.li key={r.t} layout initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 10 }} transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }} className="flex items-center justify-between rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2">
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-semibold text-white">{r.t}</span>
                <span className="block truncate text-[11px] text-[var(--muted-2)]">{r.s}</span>
              </span>
              <span className={`mono text-[13px] ${r.pos ? 'text-[var(--success)]' : 'text-white'}`}>{r.a}</span>
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
    </div>
  );
}

/** Feature bento (spec 4.4): 6-col grid, 3+3 then 2+2+2; stacked on mobile. */
export function Bento() {
  return (
    <section id="card" aria-labelledby="bento-h" className="section-bg mk-section scroll-mt-24">
      <div className="container-x">
        <SectionHeading id="bento-h" eyebrow="Features" title="A real way to pay, built on usernames" lead="Everything you need to move money with people you know online: find them, pay them, and spend what you have with a card that works everywhere." />
        <Stagger className="mt-12 grid grid-cols-1 gap-4 lg:mt-16 lg:grid-cols-6 lg:gap-5">
          <Tile className="lg:col-span-3" title="Find anyone by name" line="Paste a username and see every matching profile with photo, platform and followers.">
            <LookupMock />
          </Tile>
          <Tile className="lg:col-span-3" title="Apple Pay and Google Pay" line="Add money in a tap, then add your Okxmoney card to your phone's wallet app.">
            <WalletsMock />
          </Tile>
          <Tile className="lg:col-span-2" title="Claim links" line="Not on Okxmoney yet? They get a link and claim with the same social account.">
            <ClaimMock />
          </Tile>
          <Tile className="lg:col-span-2" title="Freeze in one tap" line="Lost your phone? Freeze your card instantly and unfreeze when you are ready.">
            <FreezeMock />
          </Tile>
          <Tile className="lg:col-span-2" title="Live balance and activity" line="See every payment, card spend and top-up the moment it happens.">
            <BalanceMock />
          </Tile>
        </Stagger>
      </div>
    </section>
  );
}
