'use client';
import { useEffect, useMemo, useState } from 'react';
import { BETA_TOPUP_MAX_USD, CHAINS, getChain, HOME_CHAIN, quoteOnRamp, toMicro, type NetworkId } from '@okxmoney/shared';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { useShell } from '@/components/app/AppShell';
import { AmountInput } from '@/components/app/AmountInput';
import { Qr } from '@/components/app/Qr';
import { LinkedWallets } from '@/components/app/LinkedWallets';
import { Card, CopyRow, EmptyState, ErrorState, InlineError, KV, MobileSubtitle, Notice, PageHeader, SectionTitle, SelectField, Skeleton, SkeletonRows, StatusChip, Tabs, TextField, useToast, cx } from '@/components/app/primitives';
import { IconAlert, IconBank, IconCard, IconCheck } from '@/components/app/icons';
import { api } from '@/lib/api';
import { mutate, useApi, useDebounced } from '@/lib/hooks';
import { asList, parseAmount, relTime, shortAddr, toAmountString, usd } from '@/lib/format';

export default function AddMoneyPage() {
  const { me } = useShell();
  const fiatOn = me.features ? me.features.onramp : true;
  const [tab, setTab] = useState<'fiat' | 'crypto'>(fiatOn ? 'fiat' : 'crypto');
  useEffect(() => { if (!fiatOn || new URLSearchParams(window.location.search).get('tab') === 'crypto') setTab('crypto'); }, [fiatOn]);
  const subtitle = fiatOn ? 'Top up from a bank, a card, or USDC / USDT.' : 'Send USDC to your own Okxmoney address. It shows up in your balance after a few confirmations.';
  return (
    <div className="mx-auto max-w-[720px]">
      <PageHeader title="Add money" subtitle={subtitle} />
      <MobileSubtitle>{subtitle}</MobileSubtitle>
      {fiatOn && <Tabs value={tab} onChange={setTab} className="mb-6" items={[{ value: 'fiat', label: 'From a bank or card' }, { value: 'crypto', label: 'From crypto' }]} />}
      {tab === 'fiat' && fiatOn ? <FromFiat /> : <FromCrypto />}
    </div>
  );
}

const METHODS = [
  { id: 'apple_pay', label: 'Apple Pay', icon: <PlatformIcon platform="applepay" size={34} /> },
  { id: 'google_pay', label: 'Google Pay', icon: <PlatformIcon platform="googlepay" size={34} /> },
  { id: 'card', label: 'Debit or credit card', icon: <IconCard size={20} /> },
  { id: 'bank_transfer', label: 'Bank transfer', icon: <IconBank size={20} /> },
] as const;

function FromFiat() {
  const { me } = useShell();
  const toast = useToast();
  const [method, setMethod] = useState<(typeof METHODS)[number]['id']>('card');
  const [amount, setAmount] = useState('50');
  const [quote, setQuote] = useState<any>(null);
  const [qErr, setQErr] = useState<string | null>(null);
  const [qLoading, setQLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<any>(null);
  const amt = toAmountString(amount);
  const overBetaCap = (a: string) => me.paperMode && parseAmount(a) > toMicro(String(BETA_TOPUP_MAX_USD));
  const dAmt = useDebounced(amt, 350);
  const local = useMemo(() => (amt ? quoteOnRamp(toMicro(amt)) : null), [amt]);
  const country = me.user.country ?? 'US';

  useEffect(() => {
    if (!dAmt || parseAmount(dAmt) < toMicro('5') || overBetaCap(dAmt)) { setQuote(null); return; }
    let live = true;
    setQLoading(true);
    setQErr(null);
    api('/v1/onramp/quote', { method: 'POST', body: { amount: dAmt, method, country } })
      .then((r) => { if (live) setQuote(r); })
      .catch((e) => { if (live) { setQuote(null); setQErr(e instanceof Error ? e.message : 'Could not get a price'); } })
      .finally(() => { if (live) setQLoading(false); });
    return () => { live = false; };
  }, [dAmt, method, country]);

  // API quote: { quoteId, provider, youPay (fiat, 2dp), youPayCurrency, youGet, providerFee, okxmoneySpread, totalFees, expiresAt }
  const payCcy: string = quote?.youPayCurrency ?? 'USD';
  const youPay = quote?.youPay ?? (local ? (Number(local.youPay) / 1e6).toFixed(2) : null);
  const youGet = quote?.youGet ?? amt;
  const providerFee = quote?.providerFee ?? (local ? (Number(local.providerFee) / 1e6).toFixed(2) : null);
  const spread = quote?.okxmoneySpread ?? (local ? (Number(local.okxmoneySpread) / 1e6).toFixed(2) : null);
  const payText = (v: string) => (payCcy === 'USD' ? usd(v) : `${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${payCcy}`);

  const confirm = async () => {
    const quoteId = quote?.quoteId;
    if (!quoteId) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<any>('/v1/onramp/orders', { method: 'POST', body: { quoteId }, idempotent: true });
      if (String(r.status).toUpperCase() === 'COMPLETED') {
        setDone(r);
        mutate('/v1/me');
        mutate('/v1/activity');
      } else if (r.hostedUrl) {
        window.open(r.hostedUrl, '_blank', 'noopener');
        toast('Finish paying in the new tab. Your balance updates as soon as it clears.', 'info');
      } else {
        setDone(r);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not start the payment');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="flex flex-col items-center gap-4 py-8 text-center">
        <span className="sm-pop grid h-16 w-16 place-items-center rounded-full bg-[var(--success)] text-[var(--ink)]"><IconCheck size={30} /></span>
        <h2 className="text-2xl font-semibold">{String(done.status).toUpperCase() === 'COMPLETED' ? <><span className="mono">{usd(youGet)}</span> added</> : 'On its way'}</h2>
        <p className="text-[var(--muted)]">{String(done.status).toUpperCase() === 'COMPLETED' ? 'Your balance is ready to use.' : "We'll let you know the moment it lands."}</p>
        <button type="button" className="btn btn-ghost" onClick={() => setDone(null)}>Add more</button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div role="radiogroup" aria-label="How do you want to pay?" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {METHODS.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={method === m.id} onClick={() => setMethod(m.id)} className="sm-radio-card flex h-[76px] flex-col items-center justify-center gap-1.5 px-2 text-center text-[13px] font-medium">
            <span className="grid h-6 place-items-center">{m.icon}</span>{m.label}
          </button>
        ))}
      </div>
      <Card><AmountInput value={amount} onChange={setAmount} label="You get" presets={[25, 50, 100, 250]} /></Card>
      <Card className="!py-3">
        {qLoading && !quote ? <div className="space-y-2 py-1"><Skeleton className="h-4" /><Skeleton className="h-4 w-2/3" /></div> : (
          <>
            <p className="py-1.5 text-[15px]">You pay <span className="mono font-medium">{youPay ? payText(youPay) : '—'}</span>, you get <span className="mono font-medium">{youGet ? usd(youGet) : '—'}</span></p>
            <div className="my-1 h-px bg-[var(--line)]" />
            <KV k="Payment partner fee" v={providerFee ? usd(providerFee) : '—'} />
            <KV k="Okxmoney fee (0.5%)" v={spread ? usd(spread) : '—'} />
            {quote?.provider && <KV k="Partner" v={<span className="font-sans">{/mock/i.test(quote.provider) ? 'Test payment (beta)' : quote.provider}</span>} />}
          </>
        )}
      </Card>
      {amt && parseAmount(amt) < toMicro('5') && <Notice tone="warn">The smallest top-up is $5.</Notice>}
      {amt && overBetaCap(amt) && <Notice tone="warn">In the beta you can add up to ${BETA_TOPUP_MAX_USD.toLocaleString('en-US')} at a time.</Notice>}
      <InlineError>{qErr ?? err}</InlineError>
      <button type="button" className="btn btn-primary btn-lg w-full" disabled={!quote || busy || qLoading} onClick={confirm}>{busy ? 'Working…' : youPay ? `Pay ${payText(youPay)}` : 'Continue'}</button>
      {me.paperMode && <p className="text-center text-[13px] text-[var(--muted-2)]">Beta: this completes instantly with test money.</p>}
    </div>
  );
}

function FromCrypto() {
  const { me } = useShell();
  const q = useApi<any>('/v1/deposits/addresses');
  const order = CHAINS.map((c) => c.id);
  const addresses = asList<any>(q.data, 'addresses').slice().sort((a, b) => order.indexOf(a.network) - order.indexOf(b.network));
  const [network, setNetwork] = useState<NetworkId>(HOME_CHAIN.id);
  const sel = addresses.find((a) => a.network === network) ?? addresses[0];
  const chain = getChain(sel?.network ?? network);
  const tokens: string[] = sel?.tokens ?? chain?.tokens ?? ['USDC'];

  return (
    <div className="flex flex-col gap-6">
      {q.loading && <Card><Skeleton className="mb-4 h-10" /><Skeleton className="mx-auto h-48 w-48" /></Card>}
      {q.error && !q.loading && <Card><ErrorState error={q.error} onRetry={q.reload} /></Card>}
      {!q.loading && !q.error && addresses.length === 0 && (me.features && !me.features.deposits
        ? <Card><EmptyState title="Deposits open soon" body="Crypto deposits are not switched on yet. Check back shortly." /></Card>
        : <Card><EmptyState title="No deposit addresses yet" body="Try again in a moment." action={<button className="btn btn-ghost" onClick={q.reload}>Retry</button>} /></Card>)}
      {sel && (
        <>
          <div>
            <SectionTitle>Network</SectionTitle>
            <div role="radiogroup" aria-label="Network" className="flex flex-wrap gap-2">
              {addresses.map((a) => {
                const home = a.isHome ?? getChain(a.network)?.isHome;
                return (
                  <button key={a.network} type="button" role="radio" aria-checked={sel.network === a.network} onClick={() => setNetwork(a.network)} className="sm-radio-card flex items-center gap-2 px-4 py-2.5 text-sm font-medium">
                    {a.name ?? getChain(a.network)?.name}
                    {home && <span className="rounded-full bg-[var(--accent-b)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink)]">Home · mainnet</span>}
                  </button>
                );
              })}
            </div>
          </div>
          {sel.direct && <LinkedWallets compact />}
          <Card className="flex flex-col items-center gap-4 text-center">
            <p className="text-sm text-[var(--muted)]">{sel.direct ? `Okxmoney deposit address on ${sel.name ?? chain?.name}` : `Your ${sel.name ?? chain?.name} deposit address`}</p>
            <Qr value={sel.address} size={176} />
            <div className="w-full text-left"><CopyRow value={sel.address} /></div>
            <p className="text-sm">Supported: <span className="mono">{tokens.join(', ')}</span></p>
            <Notice tone="warn" className="flex w-full items-start gap-2 text-left"><IconAlert size={18} className="mt-0.5 shrink-0" /> <span>Only send on the network shown. Only {tokens.join(' or ')} on {sel.name ?? chain?.name}. Anything else may be lost.</span></Notice>
            {sel.direct
              ? <p className="text-[13px] text-[var(--muted-2)]">Send only from a wallet you linked above. It is added to your balance after {chain?.confirmations ?? 'a few'} confirmations.</p>
              : <p className="text-[13px] text-[var(--muted-2)]">USDT is changed to USDC automatically (0.1%). Credited after {chain?.confirmations ?? 'a few'} confirmations.</p>}
          </Card>
          {sel.direct && <ClaimForm network={sel.network} networkName={sel.name ?? chain?.name ?? sel.network} />}
          {me.paperMode && <SimulateDeposit network={sel.network} tokens={tokens} />}
        </>
      )}
      <RecentDeposits />
      <RecoverForm />
    </div>
  );
}

function ClaimForm({ network, networkName }: { network: string; networkName: string }) {
  const toast = useToast();
  const [tx, setTx] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ items: { status: string; amount: string }[] }>('/v1/deposits/claim', { method: 'POST', body: { network, tx: tx.trim() } });
      const credited = r.items.filter((d) => d.status === 'credited');
      toast(credited.length ? `${usd(credited.reduce((a, d) => a + Number(d.amount), 0))} added` : 'Found it. It is added once it has enough confirmations.', 'success');
      setTx('');
      mutate('/v1/deposits');
      mutate('/v1/me');
      mutate('/v1/activity');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not find that payment');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card as="form" onSubmit={submit} className="flex flex-col gap-3">
      <div><h2 className="text-lg font-semibold">Already sent it?</h2><p className="text-sm text-[var(--muted)]">Not showing up? Paste the transaction link or hash from {networkName}. It must come from a wallet you linked.</p></div>
      <TextField label="Transaction link or hash" className="mono" placeholder={network === 'solana' ? 'Signature or Solscan link' : '0x…'} value={tx} onChange={(e) => setTx(e.target.value)} autoComplete="off" spellCheck={false} />
      <InlineError>{err}</InlineError>
      <button type="submit" className="btn btn-primary self-start" disabled={busy || tx.trim().length < 20}>{busy ? 'Checking…' : 'Find my payment'}</button>
    </Card>
  );
}

function SimulateDeposit({ network, tokens }: { network: string; tokens: string[] }) {
  const [token, setToken] = useState(tokens[0] ?? 'USDC');
  const [amount, setAmount] = useState('100');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  useEffect(() => { if (!tokens.includes(token)) setToken(tokens[0] ?? 'USDC'); }, [tokens, token]);
  const run = async () => {
    const a = toAmountString(amount);
    if (!a) return;
    setBusy(true);
    try {
      await api('/v1/deposits/simulate', { method: 'POST', body: { network, token, amount: a } });
      toast(`Simulated ${a} ${token} deposit`, 'success');
      mutate('/v1/deposits');
      mutate('/v1/me');
      mutate('/v1/activity');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle>Test deposit</SectionTitle>
      <div className="flex flex-col gap-2 sm:flex-row">
        <select aria-label="Token" className="input sm:!w-32" value={token} onChange={(e) => setToken(e.target.value)}>{tokens.map((t) => <option key={t}>{t}</option>)}</select>
        <input aria-label="Amount" className="input mono" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />
        <button type="button" className="btn btn-primary shrink-0" disabled={busy} onClick={run}>{busy ? 'Sending…' : 'Simulate deposit'}</button>
      </div>
      <p className="text-[12px] text-[var(--muted-2)]">Up to ${BETA_TOPUP_MAX_USD.toLocaleString('en-US')} per test deposit.</p>
    </Card>
  );
}

function RecentDeposits() {
  const q = useApi<any>('/v1/deposits');
  const items = asList<any>(q.data, 'deposits').slice(0, 6);
  if (q.loading) return <Card><SkeletonRows n={2} /></Card>;
  if (q.error || !items.length) return null;
  return (
    <Card pad={false} className="p-4">
      <SectionTitle>Recent deposits</SectionTitle>
      <ul>
        {items.map((d) => (
          <li key={d.id} className="flex items-center gap-3 border-b border-[var(--line)] py-2.5 last:border-0">
            <div className="min-w-0 flex-1"><p className="text-[15px]">{d.token} on {getChain(d.network)?.name ?? d.network}</p><p className="mono truncate text-[12px] text-[var(--muted-2)]">{shortAddr(d.txHash ?? '', 8)} · {relTime(d.createdAt)}</p></div>
            <span className="mono">{usd(d.amount)}</span>
            <StatusChip status={d.status} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

function RecoverForm() {
  const [network, setNetwork] = useState<string>(HOME_CHAIN.id);
  const [txHash, setTxHash] = useState('');
  const [token, setToken] = useState('USDC');
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState(false);
  const list = useApi<any>('/v1/deposits/recovery');
  const tickets = asList<any>(list.data, 'recoveries');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (txHash.trim().length < 20) { setErr('Paste the full transaction hash'); return; }
    if (amount && !toAmountString(amount)) { setErr('Amount looks wrong'); return; }
    setBusy(true);
    setErr(null);
    try {
      await api('/v1/deposits/recovery', { method: 'POST', body: { network, txHash: txHash.trim(), token, ...(amount ? { amount: toAmountString(amount) } : {}) } });
      setOk(true);
      setTxHash('');
      setAmount('');
      mutate('/v1/deposits/recovery');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not file the request');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card as="form" onSubmit={submit} className="flex flex-col gap-4">
      <div><h2 className="text-lg font-semibold">Recover a deposit</h2><p className="text-sm text-[var(--muted)]">Sent on the wrong network or the wrong token? Tell us and our team will look into it.</p></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Network you sent on" value={network} onChange={(e) => setNetwork(e.target.value)}>
          {CHAINS.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          <option value="other">Other / not sure</option>
        </SelectField>
        <SelectField label="Token" value={token} onChange={(e) => setToken(e.target.value)}>
          <option>USDC</option><option>USDT</option><option value="OTHER">Something else</option>
        </SelectField>
      </div>
      <TextField label="Transaction hash" className="mono" placeholder="0x… or signature" value={txHash} onChange={(e) => setTxHash(e.target.value)} autoComplete="off" spellCheck={false} />
      <TextField label="Amount (optional)" inputMode="decimal" className="mono" placeholder="100.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
      <InlineError>{err}</InlineError>
      {ok && <Notice tone="success">Got it. We&apos;ll update you here and by notification.</Notice>}
      <button type="submit" className="btn btn-primary self-start" disabled={busy}>{busy ? 'Sending…' : 'File recovery request'}</button>
      {tickets.length > 0 && (
        <ul className={cx('mt-2 border-t border-[var(--line)] pt-3')}>
          {tickets.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-2 text-sm">
              <span className="mono flex-1 truncate text-[var(--muted)]">{shortAddr(t.txHash, 8)}</span>
              <span>{getChain(t.network)?.name ?? t.network}</span>
              <StatusChip status={t.status} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
