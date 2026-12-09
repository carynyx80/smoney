'use client';
import { useEffect, useState } from 'react';
import { Card, CopyRow, InlineError, Notice, SectionTitle, SkeletonRows, TextField, useToast } from '@/components/app/primitives';
import { api } from '@/lib/api';
import { mutate, useApi } from '@/lib/hooks';
import { asList, relTime, shortAddr } from '@/lib/format';

interface Wallet { id: string; address: string; label: string | null; createdAt: string }
type Eip1193 = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function injected(): Eip1193 | null {
  if (typeof window === 'undefined') return null;
  return ((window as unknown as { ethereum?: Eip1193 }).ethereum) ?? null;
}

/** Wallets the user proved they own. USDC sent from these to the Smoney address is credited to them. */
export function LinkedWallets({ compact = false, purpose = 'deposits' }: { compact?: boolean; purpose?: 'deposits' | 'airdrop' }) {
  const q = useApi<{ items: Wallet[] }>('/v1/wallets');
  const items = asList<Wallet>(q.data, 'items');
  const [adding, setAdding] = useState(false);
  const toast = useToast();

  const remove = async (w: Wallet) => {
    if (!window.confirm(`Unlink ${shortAddr(w.address)}? Deposits from it will no longer be credited automatically.`)) return;
    try { await api(`/v1/wallets/${w.id}`, { method: 'DELETE' }); mutate('/v1/wallets'); toast('Wallet unlinked', 'info'); } catch (e) { toast(e instanceof Error ? e.message : 'Could not unlink', 'error'); }
  };

  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle>{purpose === 'airdrop' ? 'Your prize wallet' : 'Your wallets'}</SectionTitle>
      {!compact && <p className="text-[13px] text-[var(--muted)]">{purpose === 'airdrop' ? 'Link the wallet that should receive your prize. You sign a short message to prove it is yours; nothing is sent and it costs nothing.' : 'Link the wallets you send USDC from. Payments from a linked wallet are added to your balance automatically.'}</p>}
      {q.loading && <SkeletonRows n={1} />}
      {!q.loading && items.length === 0 && !adding && <p className="text-[14px] text-[var(--muted)]">No wallet linked yet.</p>}
      {items.length > 0 && (
        <ul className="flex flex-col">
          {items.map((w) => (
            <li key={w.id} className="flex items-center gap-3 border-b border-[var(--line)] py-2.5 last:border-0">
              <div className="min-w-0 flex-1">
                <p className="mono truncate text-[14px]">{w.address}</p>
                <p className="text-[12px] text-[var(--muted-2)]">{w.label ? `${w.label} · ` : ''}linked {relTime(w.createdAt)}</p>
              </div>
              <button type="button" className="btn btn-ghost !h-9 !px-3 text-[13px]" onClick={() => remove(w)}>Unlink</button>
            </li>
          ))}
        </ul>
      )}
      {adding ? <LinkWalletForm onDone={() => setAdding(false)} /> : (
        <button type="button" className="btn btn-primary self-start" onClick={() => setAdding(true)}>{items.length ? 'Link another wallet' : 'Link a wallet'}</button>
      )}
    </Card>
  );
}

function LinkWalletForm({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const [address, setAddress] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [hasWallet, setHasWallet] = useState(false);
  useEffect(() => { setHasWallet(Boolean(injected())); }, []);

  const finish = async (addr: string, sig: string) => {
    await api('/v1/wallets', { method: 'POST', body: { address: addr, signature: sig } });
    mutate('/v1/wallets');
    toast('Wallet linked', 'success');
    onDone();
  };

  const withBrowserWallet = async () => {
    const eth = injected();
    if (!eth) return;
    setBusy(true);
    setErr(null);
    try {
      const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      const addr = accounts?.[0];
      if (!addr) throw new Error('No wallet account selected.');
      const c = await api<{ address: string; message: string }>('/v1/wallets/challenge', { method: 'POST', body: { address: addr } });
      const sig = (await eth.request({ method: 'personal_sign', params: [c.message, addr] })) as string;
      await finish(addr, sig);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not link the wallet');
    } finally {
      setBusy(false);
    }
  };

  const getMessage = async () => {
    setBusy(true);
    setErr(null);
    try {
      const c = await api<{ address: string; message: string }>('/v1/wallets/challenge', { method: 'POST', body: { address: address.trim() } });
      setMessage(c.message);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not start');
    } finally {
      setBusy(false);
    }
  };

  const submitManual = async () => {
    setBusy(true);
    setErr(null);
    try { await finish(address.trim(), signature.trim()); } catch (e) { setErr(e instanceof Error ? e.message : 'Could not link the wallet'); } finally { setBusy(false); }
  };

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-[var(--line)] p-4">
      <p className="text-[14px] text-[var(--muted)]">You sign a short message with your wallet to prove it is yours. It is free and moves no funds.</p>
      {hasWallet && !message && (
        <>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={withBrowserWallet}>{busy ? 'Waiting for your wallet…' : 'Sign with my browser wallet'}</button>
          <p className="text-center text-[12px] text-[var(--muted-2)]">or sign it manually below</p>
        </>
      )}
      {!message ? (
        <>
          <TextField label="Wallet address" placeholder="0x…" className="mono" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={address} onChange={(e) => setAddress(e.target.value)}
            error={address && !ADDRESS_RE.test(address.trim()) ? 'That does not look like a wallet address.' : undefined} />
          <button type="button" className="btn btn-ghost" disabled={busy || !ADDRESS_RE.test(address.trim())} onClick={getMessage}>Get the message to sign</button>
        </>
      ) : (
        <>
          <p className="text-[13px] font-medium">1. Copy this message and sign it in your wallet (&quot;Sign message&quot;):</p>
          <pre className="mono whitespace-pre-wrap break-all rounded-xl bg-[var(--surface-2)] p-3 text-[12px]">{message}</pre>
          <CopyRow value={message} mono={false} label="Copy message" />
          <TextField label="2. Paste the signature" placeholder="0x…" className="mono" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={signature} onChange={(e) => setSignature(e.target.value)} />
          <button type="button" className="btn btn-primary" disabled={busy || signature.trim().length < 132} onClick={submitManual}>{busy ? 'Checking…' : 'Link wallet'}</button>
          <Notice tone="info">The message expires in 10 minutes.</Notice>
        </>
      )}
      <InlineError>{err}</InlineError>
      <button type="button" className="text-[13px] text-[var(--muted)] hover:text-white" onClick={onDone}>Cancel</button>
    </div>
  );
}
