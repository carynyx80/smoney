'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

export interface SlideToSendProps {
  label: string;
  onConfirm: () => Promise<void> | void;
  disabled?: boolean;
  successLabel?: string;
}

type State = 'idle' | 'dragging' | 'holding' | 'loading' | 'success';

const ROW_H = 56;
const PAD = 4;
const HANDLE = ROW_H - PAD * 2; // 48px
const HOLD_MS = 600;
const EASE = 'cubic-bezier(.2,.8,.2,1)';

/**
 * Slide-to-confirm control (spec 3.6). Drag the white handle to the end, or focus it and
 * hold Enter/Space for 600ms. On success the handle and label turn mint and pop.
 */
export function SlideToSend({ label, onConfirm, disabled = false, successLabel = 'Sent' }: SlideToSendProps) {
  const reduced = useReducedMotion();
  const rowRef = useRef<HTMLDivElement>(null);
  const [max, setMax] = useState(0);
  const [x, setX] = useState(0);
  const [state, setState] = useState<State>('idle');
  const [animate, setAnimate] = useState(true);
  const drag = useRef<{ startX: number; startPos: number; id: number } | null>(null);
  const hold = useRef<{ raf: number; start: number } | null>(null);
  const descId = useId();
  const busy = state === 'loading' || state === 'success';

  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    const measure = () => setMax(Math.max(0, el.clientWidth - HANDLE - PAD * 2));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => () => { if (hold.current) cancelAnimationFrame(hold.current.raf); }, []);

  const reset = useCallback(() => {
    setAnimate(true);
    setX(0);
    setState('idle');
  }, []);

  const confirm = useCallback(async () => {
    setAnimate(true);
    setX(max);
    setState('loading');
    try {
      await onConfirm();
      setState('success');
    } catch {
      reset();
    }
  }, [max, onConfirm, reset]);

  // ---------- pointer ----------
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || busy) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { startX: e.clientX, startPos: x, id: e.pointerId };
    setAnimate(false);
    setState('dragging');
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.id !== e.pointerId) return;
    const next = Math.min(max, Math.max(0, drag.current.startPos + (e.clientX - drag.current.startX)));
    setX(next);
  };
  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.id !== e.pointerId) return;
    drag.current = null;
    if (max > 0 && x >= max * 0.9) void confirm();
    else reset();
  };

  // ---------- keyboard: hold Enter/Space ----------
  const startHold = () => {
    if (disabled || busy || hold.current) return;
    setAnimate(false);
    setState('holding');
    const start = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / HOLD_MS);
      setX(p * max);
      if (p >= 1) {
        hold.current = null;
        void confirm();
        return;
      }
      if (hold.current) hold.current.raf = requestAnimationFrame(step);
    };
    hold.current = { raf: requestAnimationFrame(step), start };
  };
  const cancelHold = () => {
    if (!hold.current) return;
    cancelAnimationFrame(hold.current.raf);
    hold.current = null;
    reset();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (!e.repeat) startHold();
    }
  };
  const onKeyUp = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      cancelHold();
    }
  };

  const progress = max > 0 ? Math.round((x / max) * 100) : 0;
  const success = state === 'success';
  const transition = animate ? `transform 300ms ${EASE}, background-color 300ms ${EASE}` : 'none';
  const fillTransition = animate ? `width 300ms ${EASE}` : 'none';

  return (
    <div
      ref={rowRef}
      className="relative w-full select-none overflow-hidden rounded-full border"
      style={{
        height: ROW_H,
        touchAction: 'none',
        background: 'var(--surface-2)',
        borderColor: success ? 'rgba(141,181,150,0.45)' : 'var(--line)',
        opacity: disabled ? 0.5 : 1,
        transition: `border-color 300ms ${EASE}`,
      }}
    >
      {/* progress fill */}
      <div
        aria-hidden="true"
        className="absolute inset-y-0 left-0 rounded-full"
        style={{
          width: x + HANDLE + PAD * 2,
          transition: fillTransition,
          background: success
            ? 'linear-gradient(90deg, rgba(141,181,150,0.18), rgba(141,181,150,0.30))'
            : 'linear-gradient(90deg, rgba(var(--accent-a-rgb),0.22), rgba(var(--accent-b-rgb),0.16))',
        }}
      />
      {/* label */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex items-center justify-center pl-12 pr-4">
        {success ? (
          <motion.span
            className="text-[15px] font-semibold"
            style={{ color: 'var(--success)' }}
            initial={reduced ? false : { scale: 0.6, opacity: 0 }}
            animate={{ scale: [0.6, 1.12, 1], opacity: 1 }}
            transition={{ duration: reduced ? 0 : 0.3, ease: [0.2, 0.8, 0.2, 1] }}
          >
            {successLabel}
          </motion.span>
        ) : (
          <span
            className={`truncate text-[15px] font-semibold ${state === 'loading' ? 'text-[var(--muted)]' : 'shimmer-text'}`}
            style={{ opacity: state === 'loading' ? 1 : Math.max(0, 1 - (x / Math.max(1, max)) * 1.4) }}
          >
            {state === 'loading' ? 'Sending…' : label}
          </span>
        )}
      </div>
      {/* handle */}
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-describedby={descId}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={success ? 100 : progress}
        aria-valuetext={success ? successLabel : state === 'loading' ? 'Sending' : `${progress}%`}
        aria-disabled={disabled || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
        onBlur={cancelHold}
        className="absolute grid place-items-center outline-none focus-visible:ring-[3px] focus-visible:ring-[rgba(200,162,107,0.6)]"
        style={{
          top: PAD,
          left: PAD,
          width: HANDLE,
          height: HANDLE,
          borderRadius: 10,
          transform: `translateX(${x}px)`,
          transition,
          background: success ? 'var(--success)' : '#ffffff',
          color: 'var(--ink)',
          boxShadow: '0 2px 8px rgba(0,0,0,0.45)',
          cursor: disabled || busy ? 'default' : state === 'dragging' ? 'grabbing' : 'grab',
          touchAction: 'none',
        }}
      >
        {success ? (
          <motion.svg
            width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
            initial={reduced ? false : { scale: 0.6 }}
            animate={{ scale: [0.6, 1.12, 1] }}
            transition={{ duration: reduced ? 0 : 0.3, ease: [0.2, 0.8, 0.2, 1] }}
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </motion.svg>
        ) : state === 'loading' ? (
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" className="animate-spin">
            <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2.6" fill="none" />
            <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="2.6" fill="none" strokeLinecap="round" />
          </svg>
        ) : (
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M5 12h13M13 6l6 6-6 6" />
          </svg>
        )}
      </div>
      <span id={descId} className="sr-only">
        Drag the handle to the right, or press and hold Enter or Space, to confirm.
      </span>
      <span className="sr-only" aria-live="polite">{success ? successLabel : ''}</span>
    </div>
  );
}

export default SlideToSend;
