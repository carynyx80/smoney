'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { LIMITS, PLATFORM_LABEL, quoteSend, formatUsd, type PaymentObject, type Platform, type TierId } from '@okxmoney/shared';
import { SlideToSend } from '@/components/ui/SlideToSend';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { useShell } from '@/components/app/AppShell';
import { AmountInput } from '@/components/app/AmountInput';
import { RecipientLookup, recipientBody, recipientKey, recipientLabel, MatchMeta, type SelectedRecipient } from '@/components/app/RecipientLookup';
import { Sheet } from '@/components/app/Sheet';
import { ShareSheet } from '@/components/app/ShareSheet';
import { Avatar, Card, InlineError, KV, MobileSubtitle, Notice, PageHeader, Verified, CopyRow } from '@/components/app/primitives';
import { IconBack, IconCheck, IconShare } from '@/components/app/icons';
import { Qr } from '@/components/app/Qr';
import { api, ApiError } from '@/lib/api';
import { kycLevel, mutate } from '@/lib/hooks';
import { parseAmount, toAmountString } from '@/lib/format';

const PAID_KEY = 'sm_paid_recipients';
function paidBefore(key: string): boolean {
  try { return (JSON.parse(localStorage.getItem(PAID_KEY) ?? '[]') as string[]).includes(key); } catch { return false; }
}
function markPaid(key: string) {
  try {
    const s = new Set<string>(JSON.parse(localStorage.getItem(PAID_KEY) ?? '[]'));
    s.add(key);
    localStorage.setItem(PAID_KEY, JSON.stringify(Array.from(s).slice(-500)));
  } catch { /* ignore */ }
}

export default function SendPage() {
  const { me } = useShell();
  const [step, setStep] = useState<'find' | 'amount' | 'done'>('find');
  const [to, setTo] = useState<SelectedRecipient | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [initialQuery, setInitialQuery] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PaymentObject | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [firstTime, setFirstTime] = useState(true);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const t = p.get('to');
    setInitialQuery(t ? (t.includes(':') ? t.split(':')[1]! : t) : '');
    const a = p.get('amount');
    if (a && toAmountString(a)) setAmount(a);
  }, []);

  const onOkxmoney = to?.kind === 'profile' ? to.match.onOkxmoney : false;
  const tier = (me.user.tier ?? 'FREE') as TierId;
  const amountStr = toAmountString(amount || '');
  const micro = amountStr ? parseAmount(amountStr) : 0n;
  const quote = useMemo(() => quoteSend(micro, onOkxmoney, tier), [micro, onOkxmoney, tier]);
  const balance = parseAmount(me.balance);
  const verified = kycLevel(me) !== 'NONE';
  const max = verified ? LIMITS.maxPaymentVerified : LIMITS.maxPaymentUnverified;

  let problem: string | null = null;
  if (micro > 0n && micro < LIMITS.minPayment) problem = `The smallest payment is ${formatUsd(LIMITS.minPayment)}.`;
  else if (micro > max) problem = verified ? `The most you can send at once is ${formatUsd(max)}.` : `Up to ${formatUsd(max)} per payment until you verify your ID (then ${formatUsd(LIMITS.maxPaymentVerified)}).`;
  else if (quote.total > balance) problem = `Not enough balance. You have ${formatUsd(balance)}.`;
  const ready = micro >= LIMITS.minPayment && !problem;

  const pick = (r: SelectedRecipient) => {
    setTo(r);
    setFirstTime(!paidBefore(recipientKey(r)));
    setError(null);
    setStep('amount');
  };

  const send = async () => {
    if (!to || !amountStr) return;
    setError(null);
    try {
      const p = await api<PaymentObject>('/v1/payments', { method: 'POST', idempotent: true, body: { to: recipientBody(to), amount: amountStr, currency: 'USDC', note: note.trim() || undefined } });
      markPaid(recipientKey(to));
      setResult(p);
      mutate('/v1/me');
      mutate('/v1/activity');
      setTimeout(() => {
        setConfirmOpen(false);
        setStep('done');
        if (p.status === 'pending_claim' && p.claim_url) setShareOpen(true);
      }, 700);
    } catch (e) {
      const msg = e instanceof ApiError && e.code === 'insufficient_funds' ? 'Not enough balance for this payment and its fee.' : e instanceof Error ? e.message : 'Payment failed';
      setError(msg);
      setConfirmOpen(false);
      throw e;
    }
  };

  const restart = () => {
    setStep('find');
    setTo(null);
    setAmount('');
    setNote('');
    setResult(null);
    setError(null);
  };

  const label = `Slide to send ${formatUsd(micro)}`;

  return (
    <div className="mx-auto max-w-[560px]">
      <PageHeader title="Send" subtitle="Paste a username, a profile link or a phone number." />

      {step === 'find' && (
        <>
          <MobileSubtitle>Paste a username, a profile link or a phone number.</MobileSubtitle>
          {initialQuery !== null && (
            <RecipientLookup onSelect={pick} initialQuery={initialQuery} autoFocus confirmLabel={(r) => `Pay ${recipientLabel(r)}`} />
          )}
          <p className="mt-6 text-center text-[13px] text-[var(--muted-2)]">Free to people on Okxmoney. 1% (min $0.10) to people who aren&apos;t yet.</p>
        </>
      )}

      {step === 'amount' && to && (
        <div className="flex flex-col gap-5">
          <button type="button" onClick={() => setStep('find')} className="flex items-center gap-1 self-start text-sm text-[var(--muted)] hover:text-white"><IconBack size={16} /> Change recipient</button>
          <RecipientSummary to={to} />
          <Card className="flex flex-col items-center gap-2">
            <AmountInput value={amount} onChange={setAmount} autoFocus presets={[5, 10, 25, 50]} />
          </Card>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="note" className="text-[13px] font-medium text-[var(--text-2)]">Note (optional)</label>
            <input id="note" className="input" maxLength={280} placeholder="What's it for?" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>
          <Card className="!py-3">
            <KV k="Amount" v={formatUsd(quote.amount)} />
            <KV k={onOkxmoney ? 'Fee (free on Okxmoney)' : 'Fee (1%, min $0.10)'} v={formatUsd(quote.fee)} />
            <div className="my-1 h-px bg-[var(--line)]" />
            <KV k="You pay" v={formatUsd(quote.total)} strong />
            <KV k="They get" v={formatUsd(quote.recipientGets)} />
          </Card>
          {problem && <Notice tone={quote.total > balance ? 'warn' : 'error'}>{problem}{quote.total > balance && <> <Link href="/app/add" className="underline">Add money</Link></>}</Notice>}
          <InlineError>{error}</InlineError>
          {firstTime ? (
            <button type="button" className="btn btn-primary btn-lg w-full" disabled={!ready} onClick={() => setConfirmOpen(true)}>Review payment</button>
          ) : (
            <SlideToSend key={`${amountStr}-${recipientKey(to)}`} label={label} onConfirm={send} disabled={!ready} successLabel="Sent" />
          )}
        </div>
      )}

      {step === 'done' && result && to && (
        <div className="flex flex-col items-center gap-5 py-6 text-center">
          <span className="sm-pop grid h-16 w-16 place-items-center rounded-full bg-[var(--success)] text-[var(--ink)]"><IconCheck size={30} /></span>
          <div>
            <h2 className="text-2xl font-semibold">{result.status === 'pending_claim' ? 'Sent. Waiting for them to claim.' : 'Sent'}</h2>
            <p className="mono display mt-2 text-[40px] font-medium">{formatUsd(parseAmount(result.amount))}</p>
            <p className="mt-1 text-[var(--muted)]">to {recipientLabel(to)}{to.kind === 'profile' ? ` on ${PLATFORM_LABEL[to.match.platform as Platform]}` : ' on WhatsApp'}</p>
          </div>
          {result.status === 'pending_claim' && result.claim_url && (
            <Card className="w-full text-left">
              <p className="text-sm text-[var(--muted)]">They&apos;ll get a link to claim it. If they don&apos;t claim in 30 days, you get it back.</p>
              <div className="mt-3"><CopyRow value={result.claim_url} label="Claim link" /></div>
              <button type="button" className="btn btn-primary mt-3 w-full" onClick={() => setShareOpen(true)}><IconShare size={18} /> Share claim link</button>
              <div className="mt-4 flex justify-center"><Qr value={result.claim_url} size={140} /></div>
            </Card>
          )}
          <div className="flex w-full flex-col gap-2 sm:flex-row">
            <button type="button" className="btn btn-ghost flex-1" onClick={restart}>Send again</button>
            <Link href="/app/activity" className="btn btn-ghost flex-1">View activity</Link>
          </div>
        </div>
      )}

      <Sheet open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Check before you send">
        {to && (
          <div className="flex flex-col gap-4 pb-2">
            <p className="text-sm text-[var(--muted)]">First time paying this person. Make sure it&apos;s the right one.</p>
            <div className="card flex items-center gap-4 p-4">
              {to.kind === 'profile' ? (
                <Avatar src={to.match.avatarUrl} name={to.match.displayName} platform={to.match.platform} size={56} />
              ) : (
                <span className="grid h-14 w-14 place-items-center rounded-full border border-[var(--line)]"><PlatformIcon platform="whatsapp" size={24} /></span>
              )}
              <div className="min-w-0 flex-1">
                {to.kind === 'profile' ? (
                  <>
                    <p className="flex items-center gap-2 font-semibold">{to.match.displayName} {to.match.onOkxmoney && <Verified label={false} />}</p>
                    <MatchMeta m={to.match} />
                  </>
                ) : (
                  <><p className="mono font-semibold">{to.phone}</p><p className="text-[13px] text-[var(--muted)]">WhatsApp</p></>
                )}
              </div>
              <p className="mono text-xl font-medium">{formatUsd(micro)}</p>
            </div>
            {!onOkxmoney && <Notice tone="warn">They&apos;ll get a link to claim it. If they don&apos;t claim in 30 days, you get it back.</Notice>}
            <KV k="Fee" v={formatUsd(quote.fee)} />
            <KV k="You pay" v={formatUsd(quote.total)} strong />
            <SlideToSend label={label} onConfirm={send} disabled={!ready} successLabel="Sent" />
          </div>
        )}
      </Sheet>

      {result?.claim_url && (
        <ShareSheet
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          url={result.claim_url}
          title="Share claim link"
          text={`I sent you ${formatUsd(parseAmount(result.amount))} on Okxmoney. Claim it here:`}
          intro={<>Send this to {to ? recipientLabel(to) : 'them'} however you usually talk. They&apos;ll get a link to claim it. If they don&apos;t claim in 30 days, you get it back.</>}
        />
      )}
    </div>
  );
}

function RecipientSummary({ to }: { to: SelectedRecipient }) {
  if (to.kind === 'phone') {
    return (
      <div className="card flex items-center gap-3 p-4">
        <span className="grid h-12 w-12 place-items-center rounded-full border border-[var(--line)]"><PlatformIcon platform="whatsapp" size={22} /></span>
        <div><p className="mono font-semibold">{to.phone}</p><p className="text-[13px] text-[var(--muted)]">WhatsApp. They&apos;ll claim with a code.</p></div>
      </div>
    );
  }
  const m = to.match;
  return (
    <div className="card flex items-center gap-3 p-4">
      <Avatar src={m.avatarUrl} name={m.displayName} platform={m.platform} size={48} />
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 font-semibold">{m.displayName} {m.onOkxmoney && <Verified />}</p>
        <MatchMeta m={m} />
      </div>
    </div>
  );
}
