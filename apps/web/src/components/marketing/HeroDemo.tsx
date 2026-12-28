'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { VirtualCard } from '@/components/ui/VirtualCard';
import type { Platform } from '@okxmoney/shared';

const HANDLE = 'jordanlee';
const LOOP_MS = 9000;
const EASE = [0.2, 0.8, 0.2, 1] as const;

const RESULTS: { platform: Platform; name: string; followers: string; onOkxmoney?: boolean }[] = [
  { platform: 'x', name: 'Jordan Lee', followers: '12.4K', onOkxmoney: true },
  { platform: 'tiktok', name: 'jordan.lee', followers: '3.1K' },
  { platform: 'instagram', name: 'Jordan L.', followers: '870' },
];

const avatar = (p: string) => `https://api.dicebear.com/9.x/glass/svg?seed=${p}-${HANDLE}`;

/*
 * Timeline (ms):  typing 300–1400 · results 1700 · cursor 2500 · tap 3200 · amount 3700 ·
 * keys 4000/4300 · slide 4800 · sent 5500 · card 6300 · chips 6800/7100 · fade 8400 · loop 9000
 */
type Phase = 'search' | 'results' | 'cursor' | 'tap' | 'amount' | 'slide' | 'sent' | 'card' | 'fade';

interface Frame { typed: number; phase: Phase; amount: string; chips: number }
const FINAL: Frame = { typed: HANDLE.length, phase: 'card', amount: '25', chips: 2 };
const START: Frame = { typed: 0, phase: 'search', amount: '', chips: 0 };

const CONFETTI = Array.from({ length: 14 }, (_, i) => {
  const a = (i / 14) * Math.PI * 2;
  return { x: Math.cos(a) * (40 + (i % 3) * 14), y: Math.sin(a) * (26 + (i % 4) * 8) - 10, c: i % 2 ? 'var(--accent-a)' : 'var(--accent-b)', s: 4 + (i % 3) };
});

export function HeroDemo() {
  const reduced = useReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState<Frame>(START);
  const [visible, setVisible] = useState(false);
  const [loopKey, setLoopKey] = useState(0);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(!!e?.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (reduced) { setFrame(FINAL); return; }
    if (!visible) { setFrame(START); return; }
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms));
    setFrame(START);
    for (let i = 1; i <= HANDLE.length; i++) at(300 + i * 115, () => setFrame((f) => ({ ...f, typed: i })));
    const phase = (ms: number, p: Phase, extra: Partial<Frame> = {}) => at(ms, () => setFrame((f) => ({ ...f, phase: p, ...extra })));
    phase(1700, 'results');
    phase(2500, 'cursor');
    phase(3200, 'tap');
    phase(3700, 'amount');
    at(4000, () => setFrame((f) => ({ ...f, amount: '2' })));
    at(4300, () => setFrame((f) => ({ ...f, amount: '25' })));
    phase(4800, 'slide');
    phase(5500, 'sent');
    phase(6300, 'card');
    at(6800, () => setFrame((f) => ({ ...f, chips: 1 })));
    at(7100, () => setFrame((f) => ({ ...f, chips: 2 })));
    phase(8400, 'fade');
    at(LOOP_MS, () => setLoopKey((k) => k + 1));
    return () => timers.forEach(clearTimeout);
  }, [visible, reduced, loopKey]);

  const { typed, phase, amount, chips } = frame;
  const showResults = ['results', 'cursor', 'tap'].includes(phase);
  const onAmount = ['amount', 'slide', 'sent'].includes(phase);
  const onCard = phase === 'card' || phase === 'fade';
  const selected = phase === 'tap';

  return (
    <div ref={rootRef} className="relative h-full w-full" aria-hidden="true">
      <motion.div
        className="flex h-full flex-col"
        animate={{ opacity: phase === 'fade' ? 0 : 1 }}
        transition={{ duration: reduced ? 0 : 0.5, ease: EASE }}
      >
        {/* top bar */}
        <div className="flex items-center justify-between px-1 pb-4">
          <span className="text-[15px] font-semibold text-white">{onCard ? 'Your card' : onAmount ? 'Send' : 'Find someone'}</span>
          <span className="mono rounded-full border border-[var(--line)] px-2 py-0.5 text-[11px] text-[var(--muted)]">$1,284.20</span>
        </div>

        {/* search input */}
        <div className="flex h-12 items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-3.5" style={{ borderColor: typed > 0 && !onAmount && !onCard ? 'rgba(200,162,107,0.6)' : undefined }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></svg>
          <span className="mono min-w-0 truncate text-[15px] text-white">
            {HANDLE.slice(0, typed)}
            {typed === 0 && <span className="text-[var(--placeholder)]">Paste a username</span>}
          </span>
          {!onAmount && !onCard && !reduced && <span className="caret" />}
        </div>

        <div className="relative mt-4 min-h-0 flex-1">
          <AnimatePresence mode="wait">
            {(phase === 'search' || showResults) && (
              <motion.ul key="results" className="flex flex-col gap-2.5" exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}>
                {showResults &&
                  RESULTS.map((r, i) => (
                    <motion.li
                      key={r.platform}
                      initial={reduced ? false : { opacity: 0, y: 18, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: i === 0 && selected ? 1.02 : 1 }}
                      transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 380, damping: 26, delay: phase === 'results' ? i * 0.09 : 0 }}
                      className="relative flex items-center gap-3 rounded-[14px] border bg-[var(--surface-2)] p-3"
                      style={{
                        borderColor: i === 0 && selected ? 'rgba(200,162,107,0.9)' : 'var(--line)',
                        boxShadow: i === 0 && selected ? '0 0 0 3px rgba(200,162,107,0.22)' : 'none',
                        transition: 'border-color 250ms, box-shadow 250ms',
                      }}
                    >
                      <span className="relative shrink-0">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={avatar(r.platform)} alt="" width={40} height={40} className="h-10 w-10 rounded-full bg-[var(--surface-4)]" />
                        <span className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full border border-black bg-white text-black">
                          <PlatformIcon platform={r.platform} size={11} />
                        </span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-[14px] font-semibold text-white">
                          <span className="truncate">{r.name}</span>
                          {r.onOkxmoney && (
                            <svg width="14" height="14" viewBox="0 0 24 24" className="shrink-0"><circle cx="12" cy="12" r="10" fill="var(--accent-b)" /><path d="M7.5 12.5l3 3 6-6.5" stroke="#000" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
                          )}
                        </span>
                        <span className="mono block truncate text-[12px] text-[var(--muted-2)]">@{HANDLE} · {r.followers}</span>
                      </span>
                      {r.onOkxmoney ? (
                        <span className="chip shrink-0 !px-2 !py-1 !text-[10px]">On Okxmoney</span>
                      ) : (
                        <span className="shrink-0 text-[11px] text-[var(--muted-2)]">Invite</span>
                      )}
                    </motion.li>
                  ))}
              </motion.ul>
            )}

            {onAmount && (
              <motion.div
                key="amount"
                className="flex h-full flex-col"
                initial={reduced ? false : { opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -24 }}
                transition={{ duration: 0.35, ease: EASE }}
              >
                <div className="flex items-center gap-2.5 rounded-[14px] border border-[var(--line)] bg-[var(--surface-2)] p-2.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={avatar('x')} alt="" width={32} height={32} className="h-8 w-8 rounded-full bg-[var(--surface-4)]" />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white">Jordan Lee</span>
                  <PlatformIcon platform="x" size={14} className="text-[var(--muted)]" />
                </div>
                <div className="relative grid flex-1 place-items-center py-2">
                  <span className="mono display text-[52px] font-medium leading-none text-white">${amount || '0'}</span>
                  <AnimatePresence>
                    {phase === 'sent' && !reduced && (
                      <motion.div key="confetti" className="pointer-events-none absolute left-1/2 top-1/2" initial={{ opacity: 1 }} animate={{ opacity: 0 }} transition={{ duration: 1, delay: 0.3 }}>
                        {CONFETTI.map((c, i) => (
                          <motion.span
                            key={i}
                            className="absolute rounded-full"
                            style={{ width: c.s, height: c.s, background: c.c }}
                            initial={{ x: 0, y: 0, scale: 0 }}
                            animate={{ x: c.x * 1.6, y: c.y * 1.6, scale: 1 }}
                            transition={{ duration: 0.7, ease: EASE }}
                          />
                        ))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
                <div className="grid grid-cols-3 gap-1.5 pb-3">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', '⌫'].map((k) => {
                    const pressed = (k === '2' && amount === '2') || (k === '5' && amount === '25' && phase === 'amount');
                    return (
                      <span key={k} className="mono grid h-9 place-items-center rounded-[10px] text-[15px] text-white" style={{ background: pressed ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.03)', transition: 'background 150ms' }}>
                        {k}
                      </span>
                    );
                  })}
                </div>
                {/* slide row replica */}
                <div className="relative h-14 overflow-hidden rounded-full border bg-[var(--surface-2)]" style={{ borderColor: phase === 'sent' ? 'rgba(141,181,150,0.45)' : 'var(--line)' }}>
                  <motion.div
                    className="absolute inset-y-0 left-0 rounded-full"
                    style={{ background: phase === 'sent' ? 'linear-gradient(90deg, rgba(141,181,150,0.18), rgba(141,181,150,0.3))' : 'linear-gradient(90deg, rgba(var(--accent-a-rgb),0.22), rgba(var(--accent-b-rgb),0.16))' }}
                    initial={false}
                    animate={{ width: phase === 'amount' ? '56px' : '100%' }}
                    transition={{ duration: reduced ? 0 : 0.7, ease: EASE }}
                  />
                  <div className="absolute inset-0 flex items-center justify-center pl-10 text-[14px] font-semibold">
                    {phase === 'sent' ? (
                      <motion.span style={{ color: 'var(--success)' }} initial={reduced ? false : { scale: 0.6 }} animate={{ scale: [0.6, 1.12, 1] }} transition={{ duration: 0.3, ease: EASE }}>Sent</motion.span>
                    ) : (
                      <span className="shimmer-text" style={{ opacity: phase === 'slide' ? 0.2 : 1, transition: 'opacity 300ms' }}>Slide to send ${amount || '25'}</span>
                    )}
                  </div>
                  <motion.div
                    className="absolute left-1 top-1 grid h-12 w-12 place-items-center rounded-[10px] text-[var(--ink)]"
                    style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.45)' }}
                    initial={false}
                    animate={{ left: phase === 'amount' ? '4px' : 'calc(100% - 52px)', backgroundColor: phase === 'sent' ? '#8db596' : '#ffffff' }}
                    transition={{ duration: reduced ? 0 : 0.7, ease: EASE }}
                  >
                    {phase === 'sent' ? (
                      <motion.svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" initial={reduced ? false : { scale: 0.6 }} animate={{ scale: [0.6, 1.12, 1] }} transition={{ duration: 0.3 }}><path d="M5 12.5l4.5 4.5L19 7.5" /></motion.svg>
                    ) : (
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h13M13 6l6 6-6 6" /></svg>
                    )}
                  </motion.div>
                </div>
              </motion.div>
            )}

            {onCard && (
              <motion.div
                key="card"
                className="flex h-full flex-col items-center justify-center gap-4"
                initial={reduced ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.3 }}
              >
                <div className="flex items-center gap-2 self-start rounded-full border border-[rgba(141,181,150,0.35)] bg-[rgba(141,181,150,0.08)] px-3 py-1.5 text-[12px] font-semibold text-[var(--success)]">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                  $25.00 sent to @{HANDLE}
                </div>
                <motion.div
                  className="w-full"
                  initial={reduced ? false : { x: '110%', rotate: 6 }}
                  animate={{ x: 0, rotate: 0 }}
                  transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 160, damping: 20 }}
                >
                  <VirtualCard last4="4821" holder="JORDAN LEE" />
                </motion.div>
                <div className="flex w-full flex-col gap-2">
                  {(['applepay', 'googlepay'] as const).map((w, i) => (
                    <motion.div
                      key={w}
                      initial={reduced ? false : { opacity: 0, y: 10 }}
                      animate={{ opacity: chips > i ? 1 : 0, y: chips > i ? 0 : 10 }}
                      transition={{ duration: 0.35, ease: EASE }}
                      className="flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-[12px] text-[var(--text-2)]"
                    >
                      <PlatformIcon platform={w} size={15} />
                      <span>Added to {w === 'applepay' ? 'Apple Pay' : 'Google Pay'}</span>
                      <svg width="13" height="13" viewBox="0 0 24 24" className="ml-auto" fill="none" stroke="var(--success)" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                    </motion.div>
                  ))}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* cursor dot */}
          {!reduced && (phase === 'cursor' || phase === 'tap') && (
            <motion.span
              className="pointer-events-none absolute z-10 h-5 w-5 rounded-full border-2 border-white bg-white/30"
              style={{ boxShadow: '0 4px 14px rgba(0,0,0,0.5)' }}
              initial={{ left: '85%', top: '95%', opacity: 0 }}
              animate={{ left: '62%', top: '22px', opacity: 1, scale: phase === 'tap' ? [1, 0.7, 1] : 1 }}
              transition={{ duration: phase === 'tap' ? 0.25 : 0.65, ease: EASE }}
            />
          )}
        </div>
      </motion.div>
    </div>
  );
}

export default HeroDemo;
