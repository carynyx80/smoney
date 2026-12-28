'use client';

import { useId, useMemo, useState } from 'react';
import { formatUsd, quoteCashOut, quoteOnRamp, quoteSend, toMicro, LIMITS, fromMicro } from '@okxmoney/shared';
import { Reveal } from '@/components/ui/Reveal';
import { SectionHeading } from './SectionHeading';

/** Static FX table matching the mock cash-out countries. */
export const FX: { code: string; country: string; currency: string; rate: number; eta: string }[] = [
  { code: 'NG', country: 'Nigeria', currency: 'NGN', rate: 1550, eta: 'Within minutes' },
  { code: 'GH', country: 'Ghana', currency: 'GHS', rate: 15.2, eta: 'Within minutes' },
  { code: 'KE', country: 'Kenya', currency: 'KES', rate: 129, eta: 'Within minutes' },
  { code: 'ZA', country: 'South Africa', currency: 'ZAR', rate: 18.3, eta: 'Same day' },
  { code: 'US', country: 'United States', currency: 'USD', rate: 1, eta: '1 business day' },
  { code: 'GB', country: 'United Kingdom', currency: 'GBP', rate: 0.79, eta: 'Within minutes' },
  { code: 'DE', country: 'Germany', currency: 'EUR', rate: 0.92, eta: 'Within hours' },
  { code: 'MX', country: 'Mexico', currency: 'MXN', rate: 17.1, eta: 'Within minutes' },
  { code: 'BR', country: 'Brazil', currency: 'BRL', rate: 5.0, eta: 'Instant' },
  { code: 'IN', country: 'India', currency: 'INR', rate: 83.2, eta: 'Within minutes' },
  { code: 'PH', country: 'Philippines', currency: 'PHP', rate: 56.5, eta: 'Within minutes' },
];

type Mode = 'send_new' | 'cashout' | 'add';
const MODES: { id: Mode; label: string }[] = [
  { id: 'send_new', label: 'Send to someone new' },
  { id: 'cashout', label: 'Cash out to bank' },
  { id: 'add', label: 'Add money' },
];

const money = (n: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency, maximumFractionDigits: 2 }).format(n);

function parseAmount(s: string): bigint | null {
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  try { return toMicro(s); } catch { return null; }
}

/** Fee calculator (spec 4.6). Uses @okxmoney/shared fee functions. */
export function FeeCalculator() {
  const [mode, setMode] = useState<Mode>('send_new');
  const [amount, setAmount] = useState('100');
  const [country, setCountry] = useState('NG');
  const base = useId();
  const fx = FX.find((f) => f.code === country)!;

  const result = useMemo(() => {
    const micro = parseAmount(amount);
    if (micro === null) return { error: 'Enter an amount like 25 or 25.50' } as const;
    if (micro < LIMITS.minPayment) return { error: `Minimum is ${formatUsd(LIMITS.minPayment)}` } as const;
    if (micro > LIMITS.maxPaymentVerified) return { error: `Maximum is ${formatUsd(LIMITS.maxPaymentVerified)} per transaction` } as const;
    const local = (usd: number) => (fx.currency === 'USD' ? '' : `≈ ${money(usd * fx.rate, fx.currency)}`);
    if (mode === 'send_new') {
      const q = quoteSend(micro, false);
      const gets = Number(fromMicro(q.recipientGets));
      return {
        rows: [
          { k: 'They get', v: formatUsd(q.recipientGets), sub: local(gets) },
          { k: 'Okxmoney fee', v: formatUsd(q.fee), sub: '1%, min $0.10' },
          { k: 'You pay', v: formatUsd(q.total), sub: '' },
          { k: 'Estimated arrival', v: 'Instant on claim', sub: 'Waits safely for 30 days' },
        ],
      };
    }
    if (mode === 'cashout') {
      const q = quoteCashOut(micro, fx.rate);
      return {
        rows: [
          { k: 'They get', v: money(q.receiveAmount, fx.currency), sub: `Rate 1 USD = ${q.effectiveRate.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${fx.currency}` },
          { k: 'Okxmoney fee', v: formatUsd(q.fee), sub: '1%, min $0.10' },
          { k: 'You pay', v: formatUsd(q.amount), sub: 'From your balance' },
          { k: 'Estimated arrival', v: fx.eta, sub: `To a bank in ${fx.country}` },
        ],
      };
    }
    const q = quoteOnRamp(micro);
    const pay = Number(fromMicro(q.youPay));
    return {
      rows: [
        { k: 'You get', v: formatUsd(q.receiveUsdc), sub: 'Added to your balance' },
        { k: 'Okxmoney fee', v: formatUsd(q.okxmoneySpread), sub: `Plus partner fee ${formatUsd(q.providerFee)}` },
        { k: 'You pay', v: formatUsd(q.youPay), sub: local(pay) },
        { k: 'Estimated arrival', v: 'Instant', sub: 'Apple Pay, Google Pay or card' },
      ],
    };
  }, [amount, mode, fx]);

  return (
    <section id="pricing" aria-labelledby="calc-h" className="section-bg mk-section scroll-mt-24">
      <div className="container-x">
        <SectionHeading id="calc-h" eyebrow="Fee calculator" title="See exactly what it costs" lead="No hidden fees. What you see here is what the app shows before you confirm." />
        <Reveal delay={0.1}>
          <div className="card mt-12 overflow-hidden p-5 sm:p-8 lg:mt-14">
            <div role="tablist" aria-label="What do you want to do?" className="flex flex-wrap gap-2">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  role="tab"
                  type="button"
                  id={`${base}-t-${m.id}`}
                  aria-selected={mode === m.id}
                  aria-controls={`${base}-panel`}
                  onClick={() => setMode(m.id)}
                  className={`min-h-[48px] rounded-full border px-4 text-[14px] font-semibold transition-colors ${mode === m.id ? 'border-white bg-white text-[var(--ink)]' : 'border-[var(--line)] text-[var(--muted)] hover:border-[var(--line-hover)] hover:text-white'}`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div id={`${base}-panel`} role="tabpanel" aria-labelledby={`${base}-t-${mode}`} className="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:gap-12">
              <div className="flex min-w-0 flex-col gap-5">
                <div>
                  <label htmlFor={`${base}-amt`} className="mono-label mb-2 block">{mode === 'add' ? 'Amount to add (USD)' : 'Amount (USD)'}</label>
                  <div className="relative">
                    <span className="mono pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[20px] text-[var(--muted)]">$</span>
                    <input
                      id={`${base}-amt`}
                      inputMode="decimal"
                      autoComplete="off"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').replace(/(\.\d{2})\d+/, '$1'))}
                      className="input mono !h-14 !pl-9 !text-[22px]"
                      aria-describedby={`${base}-err`}
                      aria-invalid={'error' in result}
                    />
                  </div>
                  <p id={`${base}-err`} className="mt-2 min-h-[20px] text-[13px] text-[var(--error)]" aria-live="polite">{'error' in result ? result.error : ''}</p>
                </div>
                <div>
                  <label htmlFor={`${base}-cty`} className="mono-label mb-2 block">{mode === 'cashout' ? 'Bank country' : 'Their country'}</label>
                  <div className="relative">
                    <select id={`${base}-cty`} value={country} onChange={(e) => setCountry(e.target.value)} className="input !h-14 appearance-none !pr-10">
                      {FX.map((f) => (
                        <option key={f.code} value={f.code}>{f.country} ({f.currency})</option>
                      ))}
                    </select>
                    <svg className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[var(--muted)]" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
                  </div>
                </div>
              </div>
              <dl className="min-w-0 divide-y divide-[var(--line)] rounded-[14px] border border-[var(--line)] bg-black/30" aria-live="polite">
                {'rows' in result && result.rows
                  ? result.rows.map((r, i) => (
                      <div key={r.k} className="flex items-start justify-between gap-4 px-4 py-4 sm:px-5">
                        <dt className="text-[14px] text-[var(--muted)]">{r.k}</dt>
                        <dd className="min-w-0 text-right">
                          <span className={`mono block text-[17px] sm:text-[19px] ${i === 2 ? 'font-medium text-white' : 'text-[var(--text-2)]'}`}>{r.v}</span>
                          {r.sub && <span className="mono mt-0.5 block text-[12px] text-[var(--muted-2)]">{r.sub}</span>}
                        </dd>
                      </div>
                    ))
                  : ['They get', 'Okxmoney fee', 'You pay', 'Estimated arrival'].map((k) => (
                      <div key={k} className="flex items-center justify-between px-4 py-4 sm:px-5">
                        <dt className="text-[14px] text-[var(--muted)]">{k}</dt>
                        <dd className="mono text-[17px] text-[var(--muted-3)]">—</dd>
                      </div>
                    ))}
              </dl>
            </div>
            <p className="mt-6 text-[12px] leading-relaxed text-[var(--muted-2)]">
              Sending to another Okxmoney user is always free. Rates are examples; your live quote is locked for a few minutes before you confirm.
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
