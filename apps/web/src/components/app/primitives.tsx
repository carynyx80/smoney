'use client';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import type { Platform } from '@okxmoney/shared';
import { useClipboard } from '@/lib/hooks';
import { IconAlert, IconCheck, IconCopy, IconRefresh, IconVerified } from './icons';

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ');
}

/* ---------- Layout ---------- */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 hidden items-end justify-between gap-4 lg:flex">
      <div>
        <h1 className="text-[28px] font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-[15px] text-[var(--muted)]">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function MobileSubtitle({ children }: { children: ReactNode }) {
  return <p className="mb-5 text-[15px] text-[var(--muted)] lg:hidden">{children}</p>;
}

export function Card({ children, className, pad = true, as: As = 'div', ...rest }: { children: ReactNode; className?: string; pad?: boolean; as?: any; [k: string]: any }) {
  return <As className={cx('card', pad && 'p-5 sm:p-6', className)} {...rest}>{children}</As>;
}

export function SectionTitle({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="mono-label">{children}</h2>
      {action}
    </div>
  );
}

/* ---------- States ---------- */
export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div className={cx('skeleton', className)} style={style} aria-hidden />;
}

export function SkeletonRows({ n = 4 }: { n?: number }) {
  return (
    <div className="flex flex-col gap-3" role="status" aria-label="Loading">
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="flex items-center gap-3">
          <Skeleton className="h-10 w-10 shrink-0 !rounded-full" />
          <div className="flex-1 space-y-2"><Skeleton className="h-3.5 w-1/2" /><Skeleton className="h-3 w-1/3" /></div>
          <Skeleton className="h-4 w-16" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ title, body, action, icon }: { title: string; body?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      {icon && <div className="mb-2 grid h-12 w-12 place-items-center rounded-full border border-[var(--line)] text-[var(--muted)]">{icon}</div>}
      <p className="font-semibold">{title}</p>
      {body && <p className="max-w-sm text-sm text-[var(--muted)]">{body}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, title = "Couldn't load this" }: { error?: unknown; onRetry?: () => void; title?: string }) {
  const msg = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return (
    <div role="alert" className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
      <div className="mb-1 grid h-11 w-11 place-items-center rounded-full border border-[rgba(255,143,163,.3)] text-[var(--error)]"><IconAlert /></div>
      <p className="font-semibold">{title}</p>
      {msg && <p className="max-w-sm text-sm text-[var(--muted)]">{msg}</p>}
      {onRetry && <button className="btn btn-ghost mt-2 !h-10" onClick={onRetry}><IconRefresh size={16} /> Try again</button>}
    </div>
  );
}

export function InlineError({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return <p role="alert" className="mt-2 text-sm text-[var(--error)]">{children}</p>;
}

export function Notice({ children, tone = 'info', className }: { children: ReactNode; tone?: 'info' | 'warn' | 'error' | 'success'; className?: string }) {
  const colors = {
    info: 'border-[var(--line-strong)] bg-[var(--surface-2)] text-[var(--text-2)]',
    warn: 'border-[rgba(217,178,95,.35)] bg-[rgba(217,178,95,.08)] text-[#f8dc94]',
    error: 'border-[rgba(255,143,163,.35)] bg-[rgba(255,143,163,.08)] text-[var(--error)]',
    success: 'border-[rgba(141,181,150,.35)] bg-[rgba(141,181,150,.08)] text-[var(--success)]',
  }[tone];
  return <div className={cx('rounded-xl border px-4 py-3 text-sm', colors, className)}>{children}</div>;
}

/* ---------- People ---------- */
export function Avatar({ src, name, size = 40, platform }: { src?: string | null; name?: string; size?: number; platform?: string }) {
  const [broken, setBroken] = useState(false);
  const initial = (name ?? '?').replace(/^@/, '').charAt(0).toUpperCase();
  return (
    <span className="relative inline-block shrink-0" style={{ width: size, height: size }}>
      {src && !broken ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" width={size} height={size} onError={() => setBroken(true)} className="h-full w-full rounded-full border border-[var(--line)] bg-[var(--surface-3)] object-cover" />
      ) : (
        <span className="grid h-full w-full place-items-center rounded-full border border-[var(--line)] bg-[var(--surface-3)] font-semibold text-[var(--text-2)]" style={{ fontSize: size * 0.4 }}>{initial}</span>
      )}
      {platform && (
        <span className="absolute -bottom-0.5 -right-0.5 grid place-items-center rounded-full border border-[var(--line-strong)] bg-[var(--surface-1)]" style={{ width: Math.max(16, size * 0.42), height: Math.max(16, size * 0.42) }}>
          <PlatformIcon platform={platform as Platform} size={Math.max(9, size * 0.24)} />
        </span>
      )}
    </span>
  );
}

export function Verified({ label = true }: { label?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1 text-xs text-[var(--success)]">
      <IconVerified /> {label && <span>On Okxmoney</span>}
    </span>
  );
}

/* ---------- Status chips ---------- */
const STATUS_STYLE: Record<string, { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'var(--warning)' },
  pending_claim: { label: 'Pending', color: 'var(--warning)' },
  processing: { label: 'Processing', color: 'var(--warning)' },
  awaiting_approval: { label: 'Waiting', color: 'var(--warning)' },
  open: { label: 'Open', color: 'var(--warning)' },
  investigating: { label: 'Investigating', color: 'var(--warning)' },
  confirming: { label: 'Confirming', color: 'var(--warning)' },
  detected: { label: 'Detected', color: 'var(--warning)' },
  authorized: { label: 'Authorised', color: 'var(--warning)' },
  claimed: { label: 'Claimed', color: 'var(--accent-b)' },
  completed: { label: 'Completed', color: 'var(--accent-b)' },
  paid: { label: 'Paid', color: 'var(--accent-b)' },
  sent: { label: 'Sent', color: 'var(--accent-b)' },
  settled: { label: 'Settled', color: 'var(--accent-b)' },
  credited: { label: 'Added', color: 'var(--accent-b)' },
  swept: { label: 'Swept', color: 'var(--accent-b)' },
  recovered: { label: 'Recovered', color: 'var(--accent-b)' },
  approved: { label: 'Approved', color: 'var(--accent-b)' },
  active: { label: 'Active', color: 'var(--accent-b)' },
  succeeded: { label: 'Delivered', color: 'var(--accent-b)' },
  cleared: { label: 'Cleared', color: 'var(--accent-b)' },
  refunded: { label: 'Refunded', color: 'var(--accent-a)' },
  reversed: { label: 'Reversed', color: 'var(--accent-a)' },
  cancelled: { label: 'Cancelled', color: 'var(--muted-2)' },
  expired: { label: 'Expired', color: 'var(--muted-2)' },
  revoked: { label: 'Revoked', color: 'var(--muted-2)' },
  frozen: { label: 'Frozen', color: '#8ec5ff' },
  limited: { label: 'Limited', color: 'var(--warning)' },
  warned: { label: 'Warned', color: 'var(--warning)' },
  failed: { label: 'Failed', color: 'var(--error)' },
  declined: { label: 'Declined', color: 'var(--error)' },
  rejected: { label: 'Rejected', color: 'var(--error)' },
};

export function StatusChip({ status, label }: { status?: string | null; label?: string }) {
  const key = (status ?? '').toLowerCase();
  const s = STATUS_STYLE[key] ?? { label: status ?? '', color: 'var(--muted-2)' };
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2 py-[3px] text-[11px] font-medium text-[var(--text-2)]">
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
      {label ?? s.label}
    </span>
  );
}

/* ---------- Controls ---------- */
export function Tabs<T extends string>({ value, onChange, items, className, size = 'md' }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode }[]; className?: string; size?: 'sm' | 'md' }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const i = items.findIndex((it) => it.value === value);
    const n = e.key === 'ArrowRight' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    onChange(items[n]!.value);
    (ref.current?.querySelectorAll('button')[n] as HTMLButtonElement | undefined)?.focus();
  };
  return (
    <div ref={ref} role="tablist" onKeyDown={onKey} className={cx('no-scrollbar inline-flex max-w-full gap-1 overflow-x-auto rounded-full border border-[var(--line)] bg-[var(--surface-1)] p-1', className)}>
      {items.map((it) => (
        <button
          key={it.value}
          role="tab"
          type="button"
          aria-selected={value === it.value}
          tabIndex={value === it.value ? 0 : -1}
          onClick={() => onChange(it.value)}
          className={cx('shrink-0 rounded-full font-medium transition-colors', size === 'sm' ? 'h-8 px-3 text-[13px]' : 'h-9 px-4 text-sm', value === it.value ? 'bg-white text-[var(--ink)]' : 'text-[var(--muted)] hover:text-white')}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, hint, error, children, htmlFor }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-[13px] font-medium text-[var(--text-2)]">{label}</label>
      {children}
      {hint && !error && <p className="text-xs text-[var(--muted-2)]">{hint}</p>}
      {error && <p role="alert" className="text-xs text-[var(--error)]">{error}</p>}
    </div>
  );
}

export function TextField({ label, hint, error, className, ...props }: { label: ReactNode; hint?: ReactNode; error?: ReactNode } & React.InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <Field label={label} hint={hint} error={error} htmlFor={props.id ?? id}>
      <input id={props.id ?? id} className={cx('input', className)} aria-invalid={!!error || undefined} {...props} />
    </Field>
  );
}

export function SelectField({ label, hint, error, children, ...props }: { label: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode } & React.SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <Field label={label} hint={hint} error={error} htmlFor={props.id ?? id}>
      <select id={props.id ?? id} className="input appearance-none" {...props}>{children}</select>
    </Field>
  );
}

export function Toggle({ checked, onChange, label, disabled, description }: { checked: boolean; onChange: (v: boolean) => void; label: ReactNode; disabled?: boolean; description?: ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div>
        <label htmlFor={id} className="cursor-pointer text-[15px] font-medium">{label}</label>
        {description && <p className="text-[13px] text-[var(--muted)]">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cx('relative h-7 w-12 shrink-0 rounded-full border transition-colors disabled:opacity-50', checked ? 'border-transparent bg-[var(--accent-b)]' : 'border-[var(--line-strong)] bg-[var(--surface-3)]')}
      >
        <span className={cx('absolute top-[3px] h-5 w-5 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[22px]' : 'translate-x-[3px]')} style={{ transitionTimingFunction: 'var(--ease)' }} />
      </button>
    </div>
  );
}

export function CopyButton({ text, label = 'Copy', className, small }: { text: string; label?: string; className?: string; small?: boolean }) {
  const { copy, copied } = useClipboard();
  return (
    <button type="button" onClick={() => copy(text)} className={cx('btn btn-ghost', small ? '!h-9 !gap-2 !px-3 text-[13px]' : '!gap-2', className)} aria-label={`${label}: ${text.length > 40 ? text.slice(0, 40) + '…' : text}`}>
      {copied ? <IconCheck size={16} /> : <IconCopy size={16} />}
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </button>
  );
}

export function CopyRow({ value, label, mono = true }: { value: string; label?: string; mono?: boolean }) {
  return (
    <div className="flex items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] py-1.5 pl-3.5 pr-1.5">
      <div className="min-w-0 flex-1">
        {label && <p className="text-[11px] text-[var(--muted-2)]">{label}</p>}
        <p className={cx('truncate text-sm', mono && 'mono')}>{value}</p>
      </div>
      <CopyButton text={value} small />
    </div>
  );
}

export function KV({ k, v, strong }: { k: ReactNode; v: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1.5 text-sm">
      <span className="text-[var(--muted)]">{k}</span>
      <span className={cx('mono text-right', strong ? 'text-base font-medium text-white' : 'text-[var(--text-2)]')}>{v}</span>
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <span className="inline-block animate-spin rounded-full border-2 border-current border-r-transparent" style={{ width: size, height: size }} aria-hidden />;
}

/* ---------- Toasts ---------- */
type Toast = { id: number; text: string; tone: 'info' | 'success' | 'error' };
const ToastCtx = createContext<(text: string, tone?: Toast['tone']) => void>(() => {});
export function useToast() {
  return useContext(ToastCtx);
}
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s.slice(-2), { id, text, tone }]);
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), 3800);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(88px+env(safe-area-inset-bottom))] z-[80] flex flex-col items-center gap-2 px-4 lg:bottom-6">
        {items.map((t) => (
          <div key={t.id} className="sheet pointer-events-auto flex items-center gap-2 px-4 py-3 text-sm sm-toast-in">
            <span className="h-2 w-2 rounded-full" style={{ background: t.tone === 'error' ? 'var(--error)' : t.tone === 'success' ? 'var(--success)' : 'var(--accent-a)' }} />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- Misc ---------- */
export function Money({ value, className }: { value: string; className?: string }) {
  return <span className={cx('mono tabular-nums', className)}>{value}</span>;
}

export function useInterval(fn: () => void, ms: number | null) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (ms === null) return;
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [ms]);
}
