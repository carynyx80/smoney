'use client';

import { useId, useState, type ReactNode } from 'react';

export interface AccordionItem { q: string; a: ReactNode }

/** Single-open accordion; chevron rotates; content animates height (200ms ease-out). */
export function Accordion({ items, defaultOpen = null, className }: { items: AccordionItem[]; defaultOpen?: number | null; className?: string }) {
  const [open, setOpen] = useState<number | null>(defaultOpen);
  const base = useId();
  return (
    <div className={`divide-y divide-[var(--line)] rounded-[20px] border border-[var(--line)] bg-[var(--surface-1)] ${className ?? ''}`}>
      {items.map((it, i) => {
        const isOpen = open === i;
        const btnId = `${base}-b${i}`;
        const panelId = `${base}-p${i}`;
        return (
          <div key={it.q}>
            <h3 className="m-0">
              <button
                id={btnId}
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpen(isOpen ? null : i)}
                className="flex min-h-[56px] w-full items-center justify-between gap-4 rounded-[20px] px-5 py-4 text-left text-[16px] font-semibold text-white transition-colors hover:text-[var(--text-2)] sm:px-6"
              >
                <span>{it.q}</span>
                <svg
                  width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                  className="shrink-0 text-[var(--muted)]"
                  style={{ transform: isOpen ? 'rotate(180deg)' : 'none', transition: 'transform 200ms ease-out' }}
                >
                  <path d="M6 9l6 6 6-6" />
                </svg>
              </button>
            </h3>
            <div
              id={panelId}
              role="region"
              aria-labelledby={btnId}
              className="grid"
              style={{ gridTemplateRows: isOpen ? '1fr' : '0fr', transition: 'grid-template-rows 200ms ease-out' }}
            >
              <div className="overflow-hidden" {...(!isOpen ? { inert: true } : {})}>
                <div className="px-5 pb-5 text-[15px] leading-[1.6] text-[var(--muted)] sm:px-6">{it.a}</div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default Accordion;
