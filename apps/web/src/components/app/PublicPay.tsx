'use client';
import { useState } from 'react';
import Link from 'next/link';
import { formatUsd, quoteSend, toMicro } from '@okxmoney/shared';
import { SlideToSend } from '@/components/ui/SlideToSend';
import { api, ApiError } from '@/lib/api';
import { mutate, useMe } from '@/lib/hooks';
import { parseAmount, toAmountString, usd } from '@/lib/format';
import { Avatar, InlineError, KV, Notice, Verified } from './primitives';
import { IconCheck } from './icons';
import { AmountInput } from './AmountInput';

export interface Payee { displayName: string; handle: string; avatarUrl?: string | null; platform?: string }

/**
 * Shared pay card for /tip, /l and /r pages. Fixed amount or open with suggestions.
 * Requires an Okxmoney session to pay; otherwise sends to sign-in and back.
 */
export function PublicPayCard({ payee, title, note, fixedAmount, suggested, inactiveReason, onPay, payLabel = 'Pay' }: {
  payee: Payee;
  title: string;
  note?: string | null;
  fixedAmount?: string | null;
  suggested?: string[];
  inactiveReason?: string | null;
  onPay: (amount: string, note: string) => Promise<unknown>;
  payLabel?: string;
}) {
  const me = useMe();
  const [amount, setAmount] = useState(fixedAmount ?? suggested?.[1] ?? suggested?.[0] ?? '');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [paid, setPaid] = useState<string | null>(null);
  const signedIn = !!me.data;
  const unauth = me.error instanceof ApiError && me.error.status === 401;
  const amt = fixedAmount ? toAmountString(fixedAmount) : toAmountString(amount);
  const micro = amt ? parseAmount(amt) : 0n;
  const quote = quoteSend(micro, true);
  const self = me.data?.user.primaryHandle === payee.handle;
  const insufficient = signedIn && micro > parseAmount(me.data?.balance);

  const pay = async () => {
    if (!amt) return;
    setErr(null);
    try {
      await onPay(amt, msg.trim());
      mutate('/v1/me');
      mutate('/v1/activity');
      setTimeout(() => setPaid(amt), 600);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Payment failed');
      throw e;
    }
  };

  if (paid) {
    return (
      <div className="card flex flex-col items-center gap-4 p-8 text-center">
        <span className="sm-pop grid h-16 w-16 place-items-center rounded-full bg-[var(--success)] text-[var(--ink)]"><IconCheck size={30} /></span>
        <h1 className="text-2xl font-semibold">Sent <span className="mono">{usd(paid)}</span> to @{payee.handle}</h1>
        <Link href="/app" className="btn btn-ghost">Open Okxmoney</Link>
      </div>
    );
  }

  return (
    <div className="card flex flex-col items-center gap-5 p-6 text-center sm:p-8">
      <Avatar src={payee.avatarUrl} name={payee.displayName} platform={payee.platform} size={72} />
      <div>
        <h1 className="text-[22px] font-semibold">{title}</h1>
        <p className="mt-1 flex items-center justify-center gap-2 text-sm text-[var(--muted)]"><span className="mono">@{payee.handle}</span> <Verified label={false} /></p>
        {note && <p className="mt-3 text-[15px] text-[var(--text-2)]">{note}</p>}
      </div>
      {inactiveReason ? (
        <Notice className="w-full">{inactiveReason}</Notice>
      ) : (
        <>
          {fixedAmount ? (
            <p className="mono display text-[44px] font-medium tabular-nums">{usd(fixedAmount)}</p>
          ) : (
            <div className="w-full">
              {suggested && suggested.length > 0 && (
                <div className="mb-4 flex flex-wrap justify-center gap-2" role="group" aria-label="Suggested amounts">
                  {suggested.map((s) => (
                    <button key={s} type="button" aria-pressed={toAmountString(amount) === toAmountString(s)} onClick={() => setAmount(s)} className="sm-radio-card mono h-11 min-w-[72px] px-4 text-[15px]" data-active={toAmountString(amount) === toAmountString(s)}>{usd(s)}</button>
                  ))}
                </div>
              )}
              <AmountInput value={amount} onChange={setAmount} label="Or enter an amount" />
            </div>
          )}
          <input className="input" placeholder="Add a message (optional)" maxLength={280} value={msg} onChange={(e) => setMsg(e.target.value)} aria-label="Message" />
          {signedIn && !self && (
            <div className="w-full text-left">
              <KV k="Fee" v={`${formatUsd(quote.fee)} (free on Okxmoney)`} />
              <p className="text-[13px] text-[var(--muted)]">Paying from <span className="mono text-white">@{me.data?.user.primaryHandle}</span> · balance <span className="mono">{usd(me.data?.balance)}</span></p>
            </div>
          )}
          {self && <Notice className="w-full">This is your own page. Share it so others can pay you.</Notice>}
          {insufficient && <Notice tone="warn" className="w-full">Not enough balance. <Link href="/app/add" className="underline">Add money</Link></Notice>}
          <InlineError>{err}</InlineError>
          {signedIn && !self && (
            <div className="w-full"><SlideToSend label={`Slide to ${payLabel.toLowerCase()} ${amt ? formatUsd(micro) : ''}`.trim()} onConfirm={pay} disabled={!amt || micro < toMicro('1') || insufficient} successLabel="Sent" /></div>
          )}
          {unauth && (
            <Link href={`/signin?next=${encodeURIComponent(typeof window !== 'undefined' ? window.location.pathname : '/')}`} className="btn btn-primary btn-lg w-full">{payLabel} with Okxmoney<span className="arrow" aria-hidden>→</span></Link>
          )}
          {unauth && <p className="text-[12px] text-[var(--muted-2)]">Sign in with X, Instagram, TikTok or Facebook. Takes seconds.</p>}
        </>
      )}
    </div>
  );
}
