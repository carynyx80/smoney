'use client';

import { useRef, type ReactNode } from 'react';

/** Card with pointer spotlight (--mx/--my), desktop pointers only. */
export function SpotlightCard({ children, className, as = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'article' | 'li' }) {
  const ref = useRef<HTMLElement | null>(null);
  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    if (e.pointerType !== 'mouse') return;
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
    el.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
  };
  const Tag = as as 'div';
  return (
    <Tag ref={ref as React.Ref<HTMLDivElement>} onPointerMove={onMove} className={`card card-hover spotlight ${className ?? ''}`}>
      {children}
    </Tag>
  );
}
