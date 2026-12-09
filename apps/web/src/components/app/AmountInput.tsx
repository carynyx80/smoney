'use client';
import { useEffect, useId, useState } from 'react';
import { IconBackspace } from './icons';
import { cx } from './primitives';

/** Applies one keypad key to an amount string ("12.5"). Max 2 decimals, max 7 whole digits. */
export function applyKey(cur: string, key: string): string {
  if (key === 'back') return cur.slice(0, -1);
  if (key === '.') return cur.includes('.') ? cur : (cur || '0') + '.';
  if (!/^\d$/.test(key)) return cur;
  if (cur === '0') return key;
  const [w, f] = cur.split('.');
  if (f !== undefined && f.length >= 2) return cur;
  if (f === undefined && (w ?? '').length >= 7) return cur;
  return cur + key;
}

function sanitize(v: string): string {
  let s = v.replace(/[^\d.]/g, '');
  const i = s.indexOf('.');
  if (i >= 0) s = s.slice(0, i + 1) + s.slice(i + 1).replace(/\./g, '').slice(0, 2);
  return s.replace(/^0+(?=\d)/, '');
}

/**
 * Big mono amount entry. On touch devices it shows the in-app keypad (and keeps the OS keyboard away);
 * on desktop the field is a normal text input with decimal input mode.
 */
export function AmountInput({ value, onChange, label = 'Amount', autoFocus, max, hint, presets }: { value: string; onChange: (v: string) => void; label?: string; autoFocus?: boolean; max?: number; hint?: React.ReactNode; presets?: number[] }) {
  const id = useId();
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(pointer: coarse) and (max-width: 999px)');
    setCoarse(mq.matches);
  }, []);
  const over = max !== undefined && Number(value || 0) > max;
  return (
    <div className="flex flex-col items-center">
      <label htmlFor={id} className="mono-label mb-2">{label}</label>
      <div className="flex items-baseline justify-center gap-1">
        <span className="mono display text-[40px] text-[var(--muted-2)] sm:text-[48px]">$</span>
        <input
          id={id}
          value={value}
          readOnly={coarse}
          autoFocus={autoFocus && !coarse}
          inputMode={coarse ? 'none' : 'decimal'}
          autoComplete="off"
          placeholder="0"
          aria-invalid={over || undefined}
          onChange={(e) => onChange(sanitize(e.target.value))}
          className={cx('mono display w-full max-w-[11ch] bg-transparent text-center text-[56px] tabular-nums outline-none placeholder:text-[var(--surface-6)] sm:text-[60px]', over && 'text-[var(--error)]')}
          style={{ width: `${Math.max(2, (value || '0').length + 1)}ch`, boxShadow: 'none' }}
        />
      </div>
      {hint && <div className="mt-1 text-center text-[13px] text-[var(--muted)]">{hint}</div>}
      {presets && presets.length > 0 && (
        <div className="mt-3 flex flex-wrap justify-center gap-2">
          {presets.map((p) => (
            <button key={p} type="button" className="btn btn-ghost mono !h-9 !px-4 text-sm" onClick={() => onChange(String(p))}>${p}</button>
          ))}
        </div>
      )}
      <Keypad className="mt-4 lg:hidden" onKey={(k) => onChange(applyKey(value, k))} />
    </div>
  );
}

export function Keypad({ onKey, className }: { onKey: (k: string) => void; className?: string }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'back'];
  return (
    <div className={cx('grid w-full max-w-[340px] grid-cols-3 gap-1.5 select-none', className)} role="group" aria-label="Number pad">
      {keys.map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => onKey(k)}
          aria-label={k === 'back' ? 'Delete' : k === '.' ? 'Decimal point' : k}
          className="mono grid h-14 place-items-center rounded-2xl text-[24px] text-white transition active:scale-95 active:bg-white/10"
        >
          {k === 'back' ? <IconBackspace size={22} /> : k}
        </button>
      ))}
    </div>
  );
}
