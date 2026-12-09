'use client';
import { useMemo, useState } from 'react';
import { z } from 'zod';
import { COMPLIANCE_NOTE, LIMITS, formatUsd, quoteCashOut, type TierId } from '@smoney/shared';
import { SlideToSend } from '@/components/ui/SlideToSend';
import { useShell } from '@/components/app/AppShell';
import { AmountInput } from '@/components/app/AmountInput';
import { KycForm } from '@/components/app/KycForm';
import { WalletWithdraw } from '@/components/app/WalletWithdraw';
import { ConfirmSheet } from '@/components/app/Sheet';
import { flag, countryName } from '@/components/app/countries';
import { Card, EmptyState, ErrorState, InlineError, KV, MobileSubtitle, Notice, PageHeader, SectionTitle, Skeleton, SkeletonRows, StatusChip, Tabs, TextField, useToast, cx } from '@/components/app/primitives';
import { IconBack, IconBank, IconCheck, IconChevron, IconPlus, IconRefresh, IconSearch, IconTrash } from '@/components/app/icons';
import { api, ApiError } from '@/lib/api';
import { kycLevel, mutate, useApi, useCountdown } from '@/lib/hooks';
import { asList, mmss, parseAmount, relTime, toAmountString, usd } from '@/lib/format';

type Step = 'start' | 'country' | 'bank' | 'details' | 'amount' | 'quote' | 'kyc' | 'done';
interface Bene { id: string; country: string; bankName?: string; accountName?: string; label?: string; masked?: string; last4?: string; currency?: string }
interface FieldDef { name: string; label: string; required?: boolean; pattern?: string; placeholder?: string; type?: string; minLength?: number; maxLength?: number; hint?: string }

function beneLine(b: Bene) {
  return [b.bankName, b.last4 ? `•••• ${b.last4}` : null].filter(Boolean).join(' · ');
}

export default function CashOutPage() {
  const { me } = useShell();
  const bankOn = me.features ? me.features.cashout : true;
  const walletOn = me.features ? me.features.withdrawals : true;
  const [tab, setTab] = useState<'bank' | 'wallet'>(bankOn ? 'bank' : 'wallet');
  const showTabs = bankOn && walletOn;
  if (!bankOn || tab === 'wallet') {
    const sub = 'Send USDC to your own wallet on Elysium or Hyperliquid.';
    return (
      <div className="mx-auto max-w-[640px]">
        <PageHeader title="Cash out" subtitle={sub} />
        <MobileSubtitle>{sub}</MobileSubtitle>
        {showTabs && <Tabs value={tab} onChange={setTab} className="mb-6" items={[{ value: 'bank', label: 'To a bank' }, { value: 'wallet', label: 'To a wallet' }]} />}
        <WalletWithdraw />
      </div>
    );
  }
  return <BankCashOut tabs={showTabs ? <Tabs value={tab} onChange={setTab} className="mb-6" items={[{ value: 'bank', label: 'To a bank' }, { value: 'wallet', label: 'To a wallet' }]} /> : null} />;
}

function BankCashOut({ tabs }: { tabs: React.ReactNode }) {
  const { me } = useShell();
  const toast = useToast();
  const [step, setStep] = useState<Step>('start');
  const [country, setCountry] = useState<any>(null);
  const [bank, setBank] = useState<any>(null);
  const [bene, setBene] = useState<Bene | null>(null);
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<any>(null);
  const [qBusy, setQBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [payout, setPayout] = useState<any>(null);
  const [afterKyc, setAfterKyc] = useState<'quote' | 'payout'>('quote');

  const amt = toAmountString(amount);
  const micro = amt ? parseAmount(amt) : 0n;
  const balance = parseAmount(me.balance);
  const est = useMemo(() => (micro > 0n ? quoteCashOut(micro, 1, (me.user.tier ?? 'FREE') as TierId) : null), [micro, me.user.tier]);
  const beneCountry = bene?.country ?? country?.code;

  const getQuote = async () => {
    if (!amt || !beneCountry) return;
    setQBusy(true);
    setErr(null);
    try {
      // API: { quoteId, amount, fee, netAmount, fxRate, receiveAmount, receiveCurrency, etaMinutes, expiresAt, kycRequired }
      const q = await api<any>('/v1/cashout/quote', { method: 'POST', body: { amount: amt, country: beneCountry } });
      setQuote(q);
      // Every cash-out needs an ID check (BASIC, FULL above $1,000). Ask before the slide, not after.
      if (q?.kycRequired && !kycOk(kycLevel(me), q.kycRequired)) { setAfterKyc('payout'); setStep('kyc'); }
      else setStep('quote');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'kyc_required') { setAfterKyc('quote'); setStep('kyc'); }
      else setErr(e instanceof Error ? e.message : 'Could not get a quote');
    } finally {
      setQBusy(false);
    }
  };

  const confirm = async () => {
    if (!quote || !bene) return;
    setErr(null);
    try {
      const p = await api('/v1/cashout/payouts', { method: 'POST', idempotent: true, body: { quoteId: quote.quoteId, beneficiaryId: bene.id } });
      setPayout(p);
      mutate('/v1/me');
      mutate('/v1/activity');
      mutate('/v1/cashout/payouts');
      setTimeout(() => setStep('done'), 700);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'kyc_required') { setAfterKyc('payout'); setStep('kyc'); }
      else if (e instanceof ApiError && (e.code === 'quote_expired' || e.code === 'quote_used')) { setErr('That quote expired. Here is a fresh one.'); getQuote(); }
      else setErr(e instanceof Error ? e.message : 'Cash-out failed');
      throw e;
    }
  };

  const reset = () => { setStep('start'); setCountry(null); setBank(null); setBene(null); setAmount(''); setQuote(null); setPayout(null); setErr(null); };

  const back = () => {
    const prev: Partial<Record<Step, Step>> = { country: 'start', bank: 'country', details: 'bank', amount: bene && !bank ? 'start' : 'details', quote: 'amount', kyc: 'amount' };
    setErr(null);
    setStep(prev[step] ?? 'start');
  };

  return (
    <div className="mx-auto max-w-[640px]">
      <PageHeader title="Cash out" subtitle="Send your balance to a bank or mobile money account." />
      <MobileSubtitle>Send your balance to a bank or mobile money account.</MobileSubtitle>
      {tabs}
      {step !== 'start' && step !== 'done' && <button type="button" onClick={back} className="mb-4 flex items-center gap-1 text-sm text-[var(--muted)] hover:text-white"><IconBack size={16} /> Back</button>}

      {step === 'start' && <StartStep onPick={(b) => { setBene(b); setBank(null); setStep('amount'); }} onNew={() => setStep('country')} />}
      {step === 'country' && <CountryStep onPick={(c) => { setCountry(c); setStep('bank'); }} />}
      {step === 'bank' && country && <BankStep country={country} onPick={(b) => { setBank(b); setStep('details'); }} />}
      {step === 'details' && country && bank && <DetailsStep country={country} bank={bank} onSaved={(b) => { setBene(b); setStep('amount'); toast('Account saved', 'success'); }} />}

      {step === 'amount' && (
        <div className="flex flex-col gap-5">
          {bene && <div className="card flex items-center gap-3 p-4"><span className="text-2xl" aria-hidden>{flag(bene.country)}</span><div className="min-w-0"><p className="font-semibold">{bene.accountName ?? bene.label ?? 'Bank account'}</p><p className="truncate text-[13px] text-[var(--muted)]">{beneLine(bene)}</p></div></div>}
          <Card><AmountInput value={amount} onChange={setAmount} label="Cash out" hint={<>Balance <span className="mono">{formatUsd(balance)}</span> · <button type="button" className="underline" onClick={() => setAmount((Number(balance) / 1e6).toFixed(2))}>Max</button></>} /></Card>
          {est && <p className="text-center text-[13px] text-[var(--muted)]">Fee about <span className="mono">{formatUsd(est.fee)}</span> (1%, min $0.10) plus a small exchange spread. You&apos;ll see the exact amount next.</p>}
          {micro > balance && <Notice tone="warn">That&apos;s more than your balance.</Notice>}
          {micro > 0n && micro < LIMITS.minPayment && <Notice tone="warn">The smallest cash-out is $1.</Notice>}
          <InlineError>{err}</InlineError>
          <button type="button" className="btn btn-primary btn-lg w-full" disabled={!amt || micro < LIMITS.minPayment || micro > balance || qBusy} onClick={getQuote}>{qBusy ? 'Getting your rate…' : 'See quote'}</button>
        </div>
      )}

      {step === 'quote' && quote && bene && <QuoteStep quote={quote} amount={amt!} bene={bene} onRefresh={getQuote} refreshing={qBusy} onConfirm={confirm} err={err} />}

      {step === 'kyc' && (
        <Card>
          <h2 className="mb-1 text-lg font-semibold">Verify your identity</h2>
          <KycForm intro={<p className="text-sm text-[var(--muted)]">Our cash-out partner needs to know who you are for this amount. It takes about 2 minutes and you only do it once.</p>} onDone={async () => {
            toast('Thanks, you are verified', 'success');
            mutate('/v1/me');
            // Quotes are locked for about a minute; the ID check usually takes longer.
            if (afterKyc === 'quote' || !quote || (quote.expiresAt && Date.parse(quote.expiresAt) <= Date.now())) await getQuote(); else setStep('quote');
          }} />
        </Card>
      )}

      {step === 'done' && (
        <div className="flex flex-col items-center gap-4 py-6 text-center">
          <span className="sm-pop grid h-16 w-16 place-items-center rounded-full bg-[var(--success)] text-[var(--ink)]"><IconCheck size={30} /></span>
          <h2 className="text-2xl font-semibold">Cash-out on its way</h2>
          <p className="text-[var(--muted)]">{quote ? <>They receive <span className="mono text-white">{Number(quote.receiveAmount).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} {quote.receiveCurrency}</span>, usually within {quote.etaMinutes ?? 30} minutes.</> : 'We will let you know when it lands.'}</p>
          {payout?.status && <StatusChip status={payout.status} />}
          <button type="button" className="btn btn-ghost" onClick={reset}>Done</button>
        </div>
      )}

      <PayoutHistory />
      <p className="mt-8 text-xs text-[var(--muted-2)]">{COMPLIANCE_NOTE}</p>
    </div>
  );
}

function StartStep({ onPick, onNew }: { onPick: (b: Bene) => void; onNew: () => void }) {
  const q = useApi<any>('/v1/cashout/beneficiaries');
  const list = asList<Bene>(q.data, 'beneficiaries');
  const [del, setDel] = useState<Bene | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const remove = async () => {
    if (!del) return;
    setBusy(true);
    try {
      await api(`/v1/cashout/beneficiaries/${del.id}`, { method: 'DELETE' });
      mutate('/v1/cashout/beneficiaries');
      toast('Account removed', 'info');
      setDel(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <SectionTitle>Where should it go?</SectionTitle>
      <Card pad={false} className="p-2">
        {q.loading && <div className="p-3"><SkeletonRows n={2} /></div>}
        {q.error && !q.loading && <ErrorState error={q.error} onRetry={q.reload} />}
        {!q.loading && !q.error && list.length === 0 && <EmptyState icon={<IconBank />} title="No saved accounts" body="Add a bank or mobile money account. We save it for next time." />}
        <ul>
          {list.map((b) => (
            <li key={b.id} className="flex items-center gap-1">
              <button type="button" onClick={() => onPick(b)} className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-white/[.04]">
                <span className="text-2xl" aria-hidden>{flag(b.country)}</span>
                <span className="min-w-0 flex-1"><span className="block truncate font-medium">{b.accountName ?? b.label ?? 'Bank account'}</span><span className="block truncate text-[13px] text-[var(--muted)]">{beneLine(b) || countryName(b.country)}</span></span>
                <IconChevron size={16} className="text-[var(--muted-2)]" />
              </button>
              <button type="button" className="icon-btn !h-9 !w-9 shrink-0" aria-label={`Delete ${b.accountName ?? 'account'}`} onClick={() => setDel(b)}><IconTrash size={16} /></button>
            </li>
          ))}
        </ul>
      </Card>
      <button type="button" className="btn btn-primary !gap-2" onClick={onNew}><IconPlus size={18} /> New bank account</button>
      <ConfirmSheet open={!!del} onClose={() => setDel(null)} title="Remove this account?" body={del ? `${del.accountName ?? 'This account'} (${beneLine(del)}) will be removed from your saved accounts.` : ''} confirmLabel="Remove" danger busy={busy} onConfirm={remove} />
    </div>
  );
}

function CountryStep({ onPick }: { onPick: (c: any) => void }) {
  const q = useApi<any>('/v1/cashout/countries');
  const [search, setSearch] = useState('');
  const [notified, setNotified] = useState<string[]>([]);
  const all = asList<any>(q.data, 'countries');
  const list = all.filter((c) => !search || `${c.name} ${c.code} ${c.currency}`.toLowerCase().includes(search.toLowerCase()));
  const ok = list.filter((c) => c.available !== false && c.healthy !== false && !c.comingSoon);
  const soon = list.filter((c) => !(c.available !== false && c.healthy !== false && !c.comingSoon));
  const notify = async (code: string) => {
    setNotified((s) => [...s, code]);
    await api('/v1/waitlist', { method: 'POST', body: { kind: `cashout_${code}` } }).catch(() => {});
  };
  return (
    <div className="flex flex-col gap-4">
      <SectionTitle>Country</SectionTitle>
      <div className="relative"><IconSearch size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--muted-2)]" /><input className="input !pl-11" placeholder="Search countries" aria-label="Search countries" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus /></div>
      <Card pad={false} className="p-2">
        {q.loading && <div className="p-3"><SkeletonRows n={5} /></div>}
        {q.error && !q.loading && <ErrorState error={q.error} onRetry={q.reload} />}
        {!q.loading && !q.error && list.length === 0 && <EmptyState title="No match" body="Try another spelling." />}
        <ul>
          {ok.map((c) => (
            <li key={c.code}><button type="button" onClick={() => onPick(c)} className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-white/[.04]"><span className="text-2xl" aria-hidden>{flag(c.code)}</span><span className="flex-1">{c.name ?? countryName(c.code)}</span><span className="mono text-[13px] text-[var(--muted)]">{c.currency}</span><IconChevron size={16} className="text-[var(--muted-2)]" /></button></li>
          ))}
          {soon.map((c) => (
            <li key={c.code} className="flex items-center gap-3 px-3 py-3 opacity-70"><span className="text-2xl" aria-hidden>{flag(c.code)}</span><span className="flex-1">{c.name ?? countryName(c.code)} <span className="text-[12px] text-[var(--muted-2)]">Coming soon</span></span><button type="button" className="btn btn-ghost !h-8 !px-3 text-[12px]" disabled={notified.includes(c.code)} onClick={() => notify(c.code)}>{notified.includes(c.code) ? "We'll tell you" : 'Notify me'}</button></li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function BankStep({ country, onPick }: { country: any; onPick: (b: any) => void }) {
  const q = useApi<any>(`/v1/cashout/banks?country=${encodeURIComponent(country.code)}`);
  const [search, setSearch] = useState('');
  const banks = asList<any>(q.data, 'banks').filter((b) => !search || String(b.name).toLowerCase().includes(search.toLowerCase()));
  return (
    <div className="flex flex-col gap-4">
      <SectionTitle>{flag(country.code)} Bank in {country.name ?? countryName(country.code)}</SectionTitle>
      <input className="input" placeholder="Search banks" aria-label="Search banks" value={search} onChange={(e) => setSearch(e.target.value)} />
      <Card pad={false} className="p-2">
        {q.loading && <div className="p-3"><SkeletonRows n={5} /></div>}
        {q.error && !q.loading && <ErrorState error={q.error} onRetry={q.reload} />}
        {!q.loading && !q.error && banks.length === 0 && <EmptyState title="No banks found" />}
        <ul>
          {banks.map((b) => (
            <li key={b.id ?? b.name}><button type="button" onClick={() => onPick(b)} className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left hover:bg-white/[.04]"><IconBank size={18} className="text-[var(--muted)]" /><span className="flex-1">{b.name}</span>{b.type && <span className="text-[12px] text-[var(--muted-2)]">{b.type}</span>}<IconChevron size={16} className="text-[var(--muted-2)]" /></button></li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function DetailsStep({ country, bank, onSaved }: { country: any; bank: any; onSaved: (b: Bene) => void }) {
  const q = useApi<any>(`/v1/cashout/fields?country=${encodeURIComponent(country.code)}`);
  // API: { country, items: [{ key, label, pattern?, placeholder? }] }. All listed fields are required.
  // `accountName` (when listed) is filled from the account holder name input above, not shown twice.
  const all = asList<any>(q.data, 'fields').map((f): FieldDef => ({ name: f.key ?? f.name, label: f.label ?? f.key ?? f.name, required: f.required !== false, pattern: f.pattern ?? f.regex, placeholder: f.placeholder ?? f.example, type: f.type, minLength: f.minLength, maxLength: f.maxLength, hint: f.hint }));
  const wantsAccountName = all.some((f) => f.name === 'accountName');
  const fields = all.filter((f) => f.name !== 'accountName');
  const [values, setValues] = useState<Record<string, string>>({});
  const [accountName, setAccountName] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const schema = useMemo(() => {
    const shape: Record<string, z.ZodTypeAny> = {};
    for (const f of fields) {
      let s = z.string().trim();
      if (f.required) s = s.min(1, `Enter ${f.label.toLowerCase()}`);
      if (f.minLength) s = s.min(f.minLength, `${f.label} is too short`);
      if (f.maxLength) s = s.max(f.maxLength, `${f.label} is too long`);
      // Patterns may use Unicode classes like \p{L}, which need the `u` flag.
      if (f.pattern) { try { const re = new RegExp(f.pattern, 'u'); s = s.refine((v) => !v || re.test(v), `${f.label} doesn't look right`) as unknown as z.ZodString; } catch { /* bad pattern from provider */ } }
      shape[f.name] = f.required ? s : s.optional();
    }
    return z.object(shape);
  }, [fields]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = schema.safeParse(values);
    const fe: Record<string, string> = {};
    if (!r.success) for (const i of r.error.issues) fe[String(i.path[0])] ??= i.message;
    if (accountName.trim().length < 2) fe.__name = 'Enter the account holder name';
    setErrors(fe);
    if (Object.keys(fe).length) return;
    setBusy(true);
    setErr(null);
    try {
      const name = accountName.trim();
      const b = await api<any>('/v1/cashout/beneficiaries', { method: 'POST', body: { country: country.code, bankId: bank.id, bankName: bank.name, accountName: name, fields: wantsAccountName ? { ...values, accountName: name } : values } });
      mutate('/v1/cashout/beneficiaries');
      onSaved({ country: country.code, bankName: bank.name, accountName: name, ...b });
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not save this account');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card as="form" onSubmit={submit} noValidate className="flex flex-col gap-4">
      <div><h2 className="text-lg font-semibold">Account details</h2><p className="text-sm text-[var(--muted)]">{bank.name}, {country.name ?? countryName(country.code)}</p></div>
      {q.loading && <><Skeleton className="h-12" /><Skeleton className="h-12" /></>}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      <TextField label="Account holder name" autoComplete="name" value={accountName} onChange={(e) => setAccountName(e.target.value)} error={errors.__name} />
      {fields.map((f) => (
        <TextField key={f.name} label={f.label} hint={f.hint} placeholder={f.placeholder} inputMode={/number|code|routing|iban|phone|mobile/i.test(f.name) ? (f.name.match(/iban/i) ? 'text' : 'numeric') : 'text'} className={/number|iban|code|routing|sort/i.test(f.name) ? 'mono' : undefined} value={values[f.name] ?? ''} onChange={(e) => setValues((v) => ({ ...v, [f.name]: e.target.value }))} error={errors[f.name]} autoComplete="off" />
      ))}
      <p className="text-xs text-[var(--muted-2)]">Bank details are encrypted and only shared with our licensed payout partner.</p>
      <InlineError>{err}</InlineError>
      <button type="submit" className="btn btn-primary" disabled={busy || q.loading}>{busy ? 'Saving…' : 'Save and continue'}</button>
    </Card>
  );
}

function QuoteStep({ quote, amount, bene, onRefresh, refreshing, onConfirm, err }: { quote: any; amount: string; bene: Bene; onRefresh: () => void; refreshing: boolean; onConfirm: () => Promise<void>; err: string | null }) {
  const left = useCountdown(quote.expiresAt);
  const expired = !!quote.expiresAt && left === 0;
  const receive = Number(quote.receiveAmount ?? 0);
  return (
    <div className="flex flex-col gap-5">
      <Card className="flex flex-col items-center gap-1 text-center">
        <p className="mono-label">They receive</p>
        <p className="mono display text-[40px] font-medium tabular-nums">{receive.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span className="text-[22px] text-[var(--muted)]">{quote.receiveCurrency}</span></p>
        <p className="text-sm text-[var(--muted)]">to {bene.accountName ?? 'your account'} · {beneLine(bene)}</p>
      </Card>
      <Card className="!py-3">
        <KV k="You send" v={usd(amount)} />
        <KV k="Fee" v={usd(quote.fee)} />
        <KV k="Rate" v={`1 USD = ${Number(quote.fxRate).toLocaleString(undefined, { maximumFractionDigits: 4 })} ${quote.receiveCurrency}`} />
        <KV k="Arrives in" v={<span className="font-sans">about {quote.etaMinutes ?? 30} min</span>} />
        <div className="my-1 h-px bg-[var(--line)]" />
        <div className="flex items-center justify-between py-1.5 text-sm">
          <span className="text-[var(--muted)]">Rate locked for</span>
          <span className={cx('mono', left < 15 ? 'text-[var(--warning)]' : 'text-white')} aria-live="off">{expired ? 'Expired' : mmss(left)}</span>
        </div>
      </Card>
      <InlineError>{err}</InlineError>
      {expired ? (
        <button type="button" className="btn btn-primary btn-lg !gap-2" onClick={onRefresh} disabled={refreshing}><IconRefresh size={18} /> {refreshing ? 'Refreshing…' : 'Refresh quote'}</button>
      ) : (
        <>
          <SlideToSend key={quote.quoteId ?? quote.id} label={`Slide to cash out ${usd(amount)}`} onConfirm={onConfirm} successLabel="Sent" />
          <button type="button" className="mx-auto flex items-center gap-1.5 text-sm text-[var(--muted)] hover:text-white" onClick={onRefresh} disabled={refreshing}><IconRefresh size={14} /> Refresh quote</button>
        </>
      )}
    </div>
  );
}

function PayoutHistory() {
  const q = useApi<any>('/v1/cashout/payouts', { refreshInterval: 20_000 });
  const items = asList<any>(q.data, 'payouts').slice(0, 8);
  if (q.loading || q.error || !items.length) return null;
  return (
    <section className="mt-10">
      <SectionTitle>Cash-out status</SectionTitle>
      <Card pad={false} className="p-2">
        <ul>
          {items.map((p) => (
            <li key={p.id} className="flex items-center gap-3 px-3 py-3">
              <span className="text-xl" aria-hidden>{flag(p.country ?? p.beneficiary?.country)}</span>
              <div className="min-w-0 flex-1"><p className="truncate text-[15px]">{p.beneficiary?.accountName ?? p.bankName ?? 'Bank account'}</p><p className="text-[12px] text-[var(--muted-2)]">{relTime(p.createdAt)}{p.receiveAmount ? ` · ${Number(p.receiveAmount).toLocaleString()} ${p.receiveCurrency ?? ''}` : ''}</p></div>
              <span className="mono">{usd(p.amount)}</span>
              <StatusChip status={p.status} />
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

const KYC_RANK: Record<string, number> = { NONE: 0, BASIC: 1, FULL: 2 };
function kycOk(have: string, need: string): boolean {
  return (KYC_RANK[have] ?? 0) >= (KYC_RANK[need] ?? 0);
}
