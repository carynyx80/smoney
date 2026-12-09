'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';

function fmt(n: number, decimals: number) {
  return n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

/** Mono number that counts up when it enters the viewport. */
export function CountUp({ value, prefix = '', suffix = '', decimals = 0, duration = 1200, className }: { value: number; prefix?: string; suffix?: string; decimals?: number; duration?: number; className?: string }) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(reduced ? value : 0);
  const started = useRef(false);
  const from = useRef(0);

  useEffect(() => {
    if (reduced) { setShown(value); return; }
    const el = ref.current;
    if (!el) return;
    let raf = 0;
    const run = () => {
      const start = performance.now();
      const a = from.current;
      const step = (now: number) => {
        const p = Math.min(1, (now - start) / duration);
        const e = 1 - Math.pow(1 - p, 3);
        setShown(a + (value - a) * e);
        if (p < 1) raf = requestAnimationFrame(step);
        else from.current = value;
      };
      raf = requestAnimationFrame(step);
    };
    if (started.current) { run(); return () => cancelAnimationFrame(raf); }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) {
        started.current = true;
        io.disconnect();
        run();
      }
    }, { threshold: 0.3 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); };
  }, [value, duration, reduced]);

  return (
    <span ref={ref} className={`mono ${className ?? ''}`} aria-label={`${prefix}${fmt(value, decimals)}${suffix}`}>
      <span aria-hidden="true">{prefix}{fmt(shown, decimals)}{suffix}</span>
    </span>
  );
}

export default CountUp;
