'use client';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { IconClose } from './icons';
import { cx } from './primitives';

/**
 * Modal that is a bottom sheet under 1000px and a centred dialog / right drawer above.
 * Esc closes, focus is moved in and restored, Tab is trapped.
 */
export function Sheet({ open, onClose, title, children, variant = 'dialog', footer, wide }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; variant?: 'dialog' | 'drawer'; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const reduce = useReducedMotion();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const t = setTimeout(() => {
      const el = ref.current?.querySelector<HTMLElement>('[data-autofocus], input, button:not([data-close]), [href], select, textarea');
      (el ?? ref.current)?.focus();
    }, 30);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab' && ref.current) {
        const f = Array.from(ref.current.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'));
        if (!f.length) return;
        const first = f[0]!, last = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      clearTimeout(t);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      prev?.focus?.();
    };
  }, [open, onClose]);

  if (!mounted) return null;
  const drawer = variant === 'drawer';
  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[70]">
          <motion.div className="overlay absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.2 }} onClick={onClose} />
          <div className={cx('pointer-events-none absolute inset-0 flex items-end justify-center', drawer ? 'lg:items-stretch lg:justify-end' : 'lg:items-center lg:p-6')}>
            <motion.div
              ref={ref}
              role="dialog"
              aria-modal="true"
              aria-labelledby={title ? titleId : undefined}
              tabIndex={-1}
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 40 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: 40 }}
              transition={{ duration: reduce ? 0 : 0.28, ease: [0.2, 0.8, 0.2, 1] }}
              className={cx(
                'sheet pointer-events-auto flex max-h-[92dvh] w-full flex-col !rounded-b-none outline-none lg:!rounded-[20px]',
                drawer ? 'lg:h-full lg:max-h-none lg:w-[440px] lg:!rounded-none lg:!rounded-l-[20px]' : wide ? 'lg:max-w-[640px]' : 'lg:max-w-[480px]',
              )}
            >
              <div className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[var(--line-strong)] lg:hidden" aria-hidden />
              <div className="flex shrink-0 items-center justify-between gap-3 px-5 pb-2 pt-3 sm:px-6 lg:pt-5">
                <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
                <button data-close type="button" className="icon-btn !h-9 !w-9" onClick={onClose} aria-label="Close"><IconClose size={18} /></button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-[calc(20px+env(safe-area-inset-bottom))] sm:px-6">{children}</div>
              {footer && <div className="shrink-0 border-t border-[var(--line)] px-5 py-4 pb-[calc(16px+env(safe-area-inset-bottom))] sm:px-6">{footer}</div>}
            </motion.div>
          </div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/** Confirm dialog asking for a reason (admin) or a simple yes/no. */
export function ConfirmSheet({ open, onClose, title, body, confirmLabel = 'Confirm', danger, requireReason, onConfirm, busy, error }: { open: boolean; onClose: () => void; title: string; body?: ReactNode; confirmLabel?: string; danger?: boolean; requireReason?: boolean; onConfirm: (reason: string) => void; busy?: boolean; error?: string | null }) {
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const r = reasonRef.current?.value.trim() ?? '';
          if (requireReason && r.length < 3) { reasonRef.current?.focus(); return; }
          onConfirm(r);
        }}
        className="flex flex-col gap-4"
      >
        {body && <div className="text-sm text-[var(--muted)]">{body}</div>}
        {requireReason && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="reason" className="text-[13px] font-medium">Reason (required, saved to the audit log)</label>
            <textarea id="reason" ref={reasonRef} data-autofocus required minLength={3} rows={3} className="input !h-auto py-3" placeholder="Why are you doing this?" />
          </div>
        )}
        {error && <p role="alert" className="text-sm text-[var(--error)]">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button type="submit" disabled={busy} className={cx('btn', danger ? 'border border-[rgba(255,143,163,.4)] bg-[rgba(255,143,163,.12)] text-[var(--error)]' : 'btn-primary')}>{busy ? 'Working…' : confirmLabel}</button>
        </div>
      </form>
    </Sheet>
  );
}
