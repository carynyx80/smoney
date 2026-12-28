'use client';
import { useMemo, useRef, useState } from 'react';
import { useShell } from '@/components/app/AppShell';
import { AmountInput } from '@/components/app/AmountInput';
import { Card, EmptyState, ErrorState, InlineError, KV, Notice, SectionTitle, SkeletonRows, StatusChip, TextField } from '@/components/app/primitives';
import { IconAlert, IconCheck } from '@/components/app/icons';
import { api, ApiError } from '@/lib/api';
import { mutate, useApi } from '@/lib/hooks';
import { asList, parseAmount, relTime, shortAddr, toAmountString, usd } from '@/lib/format';

interface WithdrawConfig { available: boolean; fee: string; min: string; dailyLimit: string; fullKycAbove: string; networks: { network: string; name: string; tokens: string[] }[] }
interface Withdrawal { id: string; network: string; networkName: string; token: string; toAddress: string; amount: string; fee: string; total: string; status: string; txHash: string | null; explorerUrl: string | null; failureReason: string | null; createdAt: string }

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const SOLANA_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const chipStatus = (s: string) => (s === 'broadcast' ? 'processing' : s);

/** Send USDC/USDT from the Okxmoney balance to an outside wallet on a supported network. */
export function WalletWithdraw() {
  const { me } = useShell();
  const cfg = useApi<WithdrawConfig>('/v1/withdrawals/config');
  const [network, setNetwork] = useState<string | null>(null);
  const [token, setToken] = useState('USDC');
  const [address, setAddress] = useState('');
  const [amount, setAmount] = useState('');
  const [review, setReview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<Withdrawal | null>(null);
  const idemKey = useRef<string | null>(null);

  const c = cfg.data;
  const net = c?.networks.find((n) => n.network === network) ?? c?.networks[0];
  const tokens = net?.tokens ?? ['USDC'];
  const tok = tokens.includes(token) ? token : tokens[0] ?? 'USDC';
  const amt = toAmountString(amount);
  const micro = amt ? parseAmount(amt) : 0n;
  const fee = c ? parseAmount(c.fee) : 0n;
  const total = micro + fee;
  const balance = parseAmount(me.balance);
  const isSol = net?.network === 'solana';
  const addrOk = (isSol ? SOLANA_RE : ADDRESS_RE).test(address.trim());

  const problem = useMemo(() => {
    if (!c || !amt) return null;
    if (micro < parseAmount(c.min)) return `The minimum is ${usd(c.min)}.`;
    if (total > balance) return `That is more than your balance after the ${usd(c.fee)} network fee.`;
    return null;
  }, [c, amt, micro, total, balance]);

  if (cfg.loading && !c) return <Card><SkeletonRows n={3} /></Card>;
  if (cfg.error && !c) return <Card><ErrorState error={cfg.error} onRetry={cfg.reload} /></Card>;
  if (!c?.available || !net) return <Card><EmptyState title="Wallet withdrawals open soon" body="Sending to an outside wallet is not switched on yet." /></Card>;

  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      idemKey.current ??= crypto.randomUUID();
      const w = await api<Withdrawal>('/v1/withdrawals', { method: 'POST', headers: { 'idempotency-key': idemKey.current }, body: { network: net.network, token: tok, address: address.trim(), amount: amt } });
      setDone(w);
      idemKey.current = null;
      mutate('/v1/me');
      mutate('/v1/activity');
      mutate('/v1/withdrawals');
    } catch (e) {
      setErr(e instanceof ApiError && e.code === 'kyc_required' ? `${e.message} Go to Settings to verify.` : e instanceof Error ? e.message : 'Withdrawal failed');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="flex flex-col items-center gap-4 py-6 text-center">
        <span className="sm-pop grid h-16 w-16 place-items-center rounded-full bg-[var(--success)] text-[var(--ink)]"><IconCheck size={30} /></span>
        <h2 className="text-2xl font-semibold"><span className="mono">{usd(done.amount)}</span> {done.status === 'sent' ? 'sent' : 'on its way'}</h2>
        <p className="text-[var(--muted)]">{done.token} to <span className="mono text-white">{shortAddr(done.toAddress)}</span> on {done.networkName}.</p>
        <StatusChip status={chipStatus(done.status)} />
        {done.explorerUrl && <a href={done.explorerUrl} target="_blank" rel="noopener noreferrer" className="text-sm text-[var(--accent-b)] underline">View on explorer</a>}
        <button type="button" className="btn btn-ghost" onClick={() => { setDone(null); setReview(false); setAmount(''); }}>Done</button>
        <WithdrawalHistory />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <SectionTitle>Network</SectionTitle>
        <div role="radiogroup" aria-label="Network" className="flex flex-wrap gap-2">
          {c.networks.map((n) => (
            <button key={n.network} type="button" role="radio" aria-checked={net.network === n.network} onClick={() => { setNetwork(n.network); setReview(false); }} className="sm-radio-card px-4 py-2.5 text-sm font-medium">{n.name}</button>
          ))}
        </div>
      </div>
      {tokens.length > 1 && (
        <div>
          <SectionTitle>Token</SectionTitle>
          <div role="radiogroup" aria-label="Token" className="flex gap-2">
            {tokens.map((t) => <button key={t} type="button" role="radio" aria-checked={tok === t} onClick={() => setToken(t)} className="sm-radio-card px-4 py-2 text-sm font-medium mono">{t}</button>)}
          </div>
        </div>
      )}
      <TextField label={`Wallet address on ${net.name}`} placeholder={isSol ? 'Your Solana wallet address' : '0x…'} className="mono" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={address} onChange={(e) => { setAddress(e.target.value); setReview(false); }}
        error={address && !addrOk ? (isSol ? 'That does not look like a Solana wallet address.' : 'That does not look like a wallet address (0x followed by 40 characters).') : undefined} />
      <Card><AmountInput value={amount} onChange={(v) => { setAmount(v); setReview(false); }} label="They receive" /></Card>
      <Card className="!py-3">
        <KV k="Network fee" v={usd(c.fee)} />
        <KV k="Taken from your balance" v={amt ? usd(String(Number(total) / 1e6)) : '—'} strong />
        <KV k="Limit" v={`${usd(c.dailyLimit)} per 24 h`} />
      </Card>
      <Notice tone="warn" className="flex items-start gap-2"><IconAlert size={18} className="mt-0.5 shrink-0" /><span>Only send to a wallet that accepts {tok} on {net.name}. Transfers on the blockchain cannot be reversed.</span></Notice>
      <InlineError>{problem ?? err}</InlineError>
      {!review ? (
        <button type="button" className="btn btn-primary btn-lg w-full" disabled={!addrOk || !amt || !!problem} onClick={() => setReview(true)}>Review</button>
      ) : (
        <Card className="flex flex-col gap-3">
          <p className="text-[15px]">Send <span className="mono font-medium">{usd(amt)}</span> {tok} on {net.name} to</p>
          <p className="mono break-all rounded-xl bg-[var(--surface-2)] p-3 text-[13px]">{address.trim()}</p>
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost flex-1" onClick={() => setReview(false)} disabled={busy}>Edit</button>
            <button type="button" className="btn btn-primary flex-1" onClick={send} disabled={busy}>{busy ? 'Sending…' : 'Confirm and send'}</button>
          </div>
        </Card>
      )}
      <WithdrawalHistory />
    </div>
  );
}

function WithdrawalHistory() {
  const q = useApi<any>('/v1/withdrawals', { refreshInterval: 10_000 });
  const items = asList<Withdrawal>(q.data, 'items');
  if (!items.length) return null;
  return (
    <div className="mt-4 w-full text-left">
      <SectionTitle>Recent withdrawals</SectionTitle>
      <Card className="!p-0">
        {items.slice(0, 10).map((w) => (
          <div key={w.id} className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-3 last:border-0">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[14px]"><span className="mono">{usd(w.amount)}</span> {w.token} · {w.networkName}</p>
              <p className="truncate text-[12px] text-[var(--muted-2)]">
                to <span className="mono">{shortAddr(w.toAddress)}</span> · {relTime(w.createdAt)}
                {w.explorerUrl && <> · <a href={w.explorerUrl} target="_blank" rel="noopener noreferrer" className="underline">tx</a></>}
                {w.failureReason && <> · {w.failureReason}</>}
              </p>
            </div>
            <StatusChip status={chipStatus(w.status)} />
          </div>
        ))}
      </Card>
    </div>
  );
}
