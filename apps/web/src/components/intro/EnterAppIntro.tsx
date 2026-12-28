'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LogoMark } from '@/components/ui/Logo';

const DURATION = 2000; // ms, full intro
const HARD_TIMEOUT = 2500; // never block longer than this
const SKIP_AFTER = 400;
export const MUTE_KEY = 'sm_mute';
export const SEEN_KEY = 'sm_intro_seen';

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const seg = (t: number, start: number, end: number) => clamp((t - start) / (end - start));
const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);
const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);

/** Synthesised whoosh (filtered noise sweep) + low thud at the reveal. Volume ~0.4. */
function playSound(ctx: AudioContext, master: GainNode) {
  const now = ctx.currentTime;
  // whoosh: 0.25s → 1.15s
  const len = Math.floor(ctx.sampleRate * 1.0);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = buf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 1.2;
  bp.frequency.setValueAtTime(300, now + 0.25);
  bp.frequency.exponentialRampToValueAtTime(2600, now + 0.95);
  bp.frequency.exponentialRampToValueAtTime(900, now + 1.2);
  const wg = ctx.createGain();
  wg.gain.setValueAtTime(0.0001, now);
  wg.gain.setValueAtTime(0.0001, now + 0.25);
  wg.gain.exponentialRampToValueAtTime(0.55, now + 0.85);
  wg.gain.exponentialRampToValueAtTime(0.0001, now + 1.25);
  noise.connect(bp).connect(wg).connect(master);
  noise.start(now + 0.25);
  noise.stop(now + 1.3);
  // thud at reveal (~1.5s)
  const t0 = now + 1.5;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(130, t0);
  osc.frequency.exponentialRampToValueAtTime(42, t0 + 0.38);
  const og = ctx.createGain();
  og.gain.setValueAtTime(0.0001, t0);
  og.gain.exponentialRampToValueAtTime(0.9, t0 + 0.015);
  og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.45);
  osc.connect(og).connect(master);
  osc.start(t0);
  osc.stop(t0 + 0.5);
}

export interface EnterAppIntroProps {
  /** AudioContext created inside the click handler (autoplay rule). Optional. */
  audio?: AudioContext | null;
  onDone: () => void;
}

/**
 * Full-screen ~2s intro: an accent line draws, folds into an "@" that spins once and morphs into
 * the Okxmoney mark, then an accent light burst wipes outward. rAF timing + hard 2.5s timeout.
 */
export function EnterAppIntro({ audio, onDone }: EnterAppIntroProps) {
  const [t, setT] = useState(0);
  const [muted, setMuted] = useState(false);
  const [mounted, setMounted] = useState(false);
  const doneRef = useRef(false);
  const masterRef = useRef<GainNode | null>(null);
  const startRef = useRef(0);
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  const finish = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    if (masterRef.current && audio) {
      try { masterRef.current.gain.setTargetAtTime(0, audio.currentTime, 0.05); } catch { /* noop */ }
      setTimeout(() => { audio.close().catch(() => {}); }, 600);
    }
    onDoneRef.current();
  };

  useEffect(() => {
    setMounted(true);
    try { sessionStorage.setItem(SEEN_KEY, '1'); } catch { /* noop */ }
    let isMuted = false;
    try { isMuted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* noop */ }
    setMuted(isMuted);

    if (audio) {
      try {
        const master = audio.createGain();
        master.gain.value = isMuted ? 0 : 0.4;
        master.connect(audio.destination);
        masterRef.current = master;
        void audio.resume();
        playSound(audio, master);
      } catch { /* audio is optional */ }
    }

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    startRef.current = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const elapsed = now - startRef.current;
      setT(elapsed);
      if (elapsed >= DURATION) { finish(); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const hard = window.setTimeout(finish, HARD_TIMEOUT);

    const onKey = (e: KeyboardEvent) => {
      if (performance.now() - startRef.current < SKIP_AFTER) return;
      if (e.key === 'Tab') return; // allow reaching the controls
      e.preventDefault();
      finish();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(hard);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    try { localStorage.setItem(MUTE_KEY, next ? '1' : '0'); } catch { /* noop */ }
    if (masterRef.current && audio) masterRef.current.gain.setTargetAtTime(next ? 0 : 0.4, audio.currentTime, 0.03);
  };

  if (!mounted) return null;

  // ---- timeline ----
  const lineDraw = easeOut(seg(t, 80, 520)); // 0 → 1 width
  const lineFold = easeInOut(seg(t, 520, 760)); // line shrinks into the @
  const atIn = easeOut(seg(t, 560, 820));
  const atSpin = easeInOut(seg(t, 600, 1250)) * 360;
  const morph = easeInOut(seg(t, 1150, 1480)); // @ → mark
  const burst = easeOut(seg(t, 1450, 1950));
  const fadeAll = seg(t, 1800, 2000);

  const lineW = `min(${60 * lineDraw * (1 - lineFold)}vw, ${720 * lineDraw * (1 - lineFold)}px)`;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Opening Okxmoney"
      className="fixed inset-0 z-[1000] overflow-hidden bg-black"
      style={{ opacity: 1 - fadeAll * 0.15 }}
    >
      {/* accent line */}
      <div
        aria-hidden="true"
        className="absolute left-1/2 top-1/2 h-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{ width: lineW, background: 'var(--accent-grad)', boxShadow: '0 0 24px rgba(200,162,107,0.6)', opacity: 1 - lineFold * 0.9 }}
      />
      {/* @ glyph */}
      <div
        aria-hidden="true"
        className="absolute left-1/2 top-1/2 font-semibold leading-none"
        style={{
          fontSize: 120,
          transform: `translate(-50%, -54%) rotate(${atSpin}deg) scale(${(0.4 + atIn * 0.6) * (1 - morph * 0.4)})`,
          opacity: atIn * (1 - morph),
          filter: `blur(${morph * 8}px)`,
          background: 'var(--accent-grad)',
          WebkitBackgroundClip: 'text',
          backgroundClip: 'text',
          color: 'transparent',
        }}
      >
        @
      </div>
      {/* Okxmoney mark */}
      <div
        aria-hidden="true"
        className="absolute left-1/2 top-1/2"
        style={{
          transform: `translate(-50%, -50%) scale(${0.6 + morph * 0.4 + burst * 0.25}) rotate(${(1 - morph) * -90}deg)`,
          opacity: morph * (1 - burst * 0.6),
          filter: `blur(${(1 - morph) * 6}px) drop-shadow(0 0 30px rgba(200,162,107,0.55))`,
        }}
      >
        <LogoMark size={128} />
      </div>
      {/* light burst wipe */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 rounded-full"
        style={{
          width: '40vmax',
          height: '40vmax',
          transform: `translate(-50%, -50%) scale(${burst * 6})`,
          opacity: burst > 0 ? 1 - burst * 0.75 : 0,
          background: 'radial-gradient(closest-side, rgba(255,255,255,0.9), rgba(200,162,107,0.55) 40%, rgba(141,181,150,0.25) 70%, transparent)',
        }}
      />
      {/* controls */}
      <div className="absolute right-4 top-4 flex gap-2" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <button type="button" onClick={toggleMute} aria-pressed={muted} className="btn btn-ghost !h-11 !gap-2 !px-4 !text-sm" aria-label={muted ? 'Unmute intro sound' : 'Mute intro sound'}>
          {muted ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4zM22 9l-6 6M16 9l6 6" /></svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14" /></svg>
          )}
          <span>{muted ? 'Unmute' : 'Mute'}</span>
        </button>
        <button type="button" onClick={finish} className="btn btn-ghost !h-11 !gap-2 !px-4 !text-sm">
          Skip
        </button>
      </div>
      <p className="sr-only" aria-live="polite">Opening Okxmoney. Press Escape to skip.</p>
    </div>,
    document.body,
  );
}

export default EnterAppIntro;
