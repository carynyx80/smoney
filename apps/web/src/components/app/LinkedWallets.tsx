'use client';
import { useEffect, useState } from 'react';
import { Card, CopyRow, InlineError, Notice, SectionTitle, SkeletonRows, TextField, useToast } from '@/components/app/primitives';
import { api } from '@/lib/api';
import { mutate, useApi } from '@/lib/hooks';
import { asList, relTime, shortAddr } from '@/lib/format';

interface Wallet { id: string; address: string; label: string | null; createdAt: string }
type SolanaWallet = {
  connect: () => Promise<{ publicKey: { toString(): string } }>;
  signMessage: (msg: Uint8Array, enc?: string) => Promise<{ signature: Uint8Array } | Uint8Array>;
};
const SOL_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const EVM_RE = /^0x[0-9a-fA-F]{40}$/;
const validAddress = (a: string) => SOL_RE.test(a) || EVM_RE.test(a);

type Eip1193 = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };

/** OKX Wallet if installed (it supports X Layer out of the box), else any injected EVM wallet such as MetaMask. */
function evmWallet(): Eip1193 | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { okxwallet?: Eip1193; ethereum?: Eip1193 };
  return (w.okxwallet?.request ? w.okxwallet : w.ethereum) ?? null;
}

function toHex(text: string): string {
  return `0x${Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** Phantom, Solflare or Backpack, whichever is installed. */
function solanaWallet(): SolanaWallet | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { phantom?: { solana?: SolanaWallet }; solflare?: SolanaWallet; backpack?: SolanaWallet; solana?: SolanaWallet };
  return w.phantom?.solana ?? w.solana ?? w.solflare ?? w.backpack ?? null;
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Wallets the user proved they own. USDC sent from these to the Okxmoney address is credited to them. */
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
      {!compact && <p className="text-[13px] text-[var(--muted)]">{purpose === 'airdrop' ? 'Link the wallet that should receive your prize (OKX Wallet, MetaMask or any 0x wallet). Prizes are paid in USDC on X Layer. You sign a short message to prove it is yours; nothing is sent and it costs nothing.' : 'Link the wallets you send USDC from (X Layer, another EVM network or Solana). Payments from a linked wallet are added to your balance automatically.'}</p>}
      {q.loading && <SkeletonRows n={1} />}
      {!q.loading && items.length === 0 && !adding && <p className="text-[14px] text-[var(--muted)]">No wallet linked yet.</p>}
      {items.length > 0 && (
        <ul className="flex flex-col">
          {items.map((w) => (
            <li key={w.id} className="flex items-center gap-3 border-b border-[var(--line)] py-2.5 last:border-0">
              <div className="min-w-0 flex-1">
                <p className="mono truncate text-[14px]">{w.address}</p>
                {!w.address.startsWith('0x') && <p className="text-[12px] text-[var(--warn,#e0b35a)]">Solana wallet. Airdrop prizes are paid on X Layer, so link an X Layer (0x…) wallet too.</p>}
                <p className="text-[12px] text-[var(--muted-2)]">{w.label ? `${w.label} · ` : ''}linked {relTime(w.createdAt)}</p>
              </div>
              <button type="button" className="btn btn-ghost !h-9 !px-3 text-[13px]" onClick={() => remove(w)}>Unlink</button>
            </li>
          ))}
        </ul>
      )}
      {adding ? <LinkWalletForm purpose={purpose} onDone={() => setAdding(false)} /> : (
        <button type="button" className="btn btn-primary self-start" onClick={() => setAdding(true)}>{items.length ? 'Link another wallet' : 'Link a wallet'}</button>
      )}
    </Card>
  );
}

function LinkWalletForm({ onDone, purpose }: { onDone: () => void; purpose: 'deposits' | 'airdrop' }) {
  const toast = useToast();
  const [address, setAddress] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [signature, setSignature] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [has, setHas] = useState({ evm: false, solana: false });
  // Prizes are paid on X Layer, so the airdrop form only takes 0x wallets.
  const airdrop = purpose === 'airdrop';
  useEffect(() => { setHas({ evm: Boolean(evmWallet()), solana: !airdrop && Boolean(solanaWallet()) }); }, [airdrop]);
  const addressOk = (a: string) => (airdrop ? EVM_RE.test(a) : validAddress(a));

  const finish = async (addr: string, sig: string) => {
    await api('/v1/wallets', { method: 'POST', body: { address: addr, signature: sig } });
    mutate('/v1/wallets');
    toast('Wallet linked', 'success');
    onDone();
  };

  const challenge = (addr: string) => api<{ address: string; message: string }>('/v1/wallets/challenge', { method: 'POST', body: { address: addr } });

  const signEvm = async () => {
    const eth = evmWallet();
    if (!eth) throw new Error('No wallet found in this browser.');
    const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
    const addr = accounts?.[0];
    if (!addr) throw new Error('No wallet account selected.');
    const c = await challenge(addr);
    const sig = (await eth.request({ method: 'personal_sign', params: [toHex(c.message), addr] })) as string;
    await finish(addr, sig);
  };

  const signSolana = async () => {
    const sol = solanaWallet();
    if (!sol) throw new Error('No Solana wallet found in this browser.');
    const { publicKey } = await sol.connect();
    const addr = publicKey?.toString();
    if (!addr) throw new Error('No wallet account selected.');
    const c = await challenge(addr);
    const res = await sol.signMessage(new TextEncoder().encode(c.message), 'utf8');
    const bytes = res instanceof Uint8Array ? res : res.signature;
    await finish(addr, toBase64(bytes));
  };

  const withBrowserWallet = async (sign: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await sign();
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
      const c = await challenge(address.trim());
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
      {(has.evm || has.solana) && !message && (
        <>
          {has.evm && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => withBrowserWallet(signEvm)}>{busy ? 'Waiting for your wallet…' : 'Connect wallet and sign'}</button>}
          {has.solana && <button type="button" className={`btn ${has.evm ? 'btn-ghost' : 'btn-primary'}`} disabled={busy} onClick={() => withBrowserWallet(signSolana)}>{busy ? 'Waiting for your wallet…' : 'Connect Solana wallet and sign'}</button>}
          <p className="text-center text-[12px] text-[var(--muted-2)]">or sign it manually below</p>
        </>
      )}
      {!message ? (
        <>
          <TextField label="Wallet address" placeholder="0x…" className="mono" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={address} onChange={(e) => setAddress(e.target.value)}
            error={address && !addressOk(address.trim()) ? 'That does not look like a wallet address.' : undefined} />
          <button type="button" className="btn btn-ghost" disabled={busy || !addressOk(address.trim())} onClick={getMessage}>Get the message to sign</button>
        </>
      ) : (
        <>
          <p className="text-[13px] font-medium">1. Copy this message and sign it in your wallet (&quot;Sign message&quot;):</p>
          <pre className="mono whitespace-pre-wrap break-all rounded-xl bg-[var(--surface-2)] p-3 text-[12px]">{message}</pre>
          <CopyRow value={message} mono={false} label="Copy message" />
          <TextField label="2. Paste the signature" placeholder={address.trim().startsWith('0x') ? '0x…' : 'Signature (base58, base64 or hex)'} className="mono" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={signature} onChange={(e) => setSignature(e.target.value)} />
          <button type="button" className="btn btn-primary" disabled={busy || signature.trim().length < 80} onClick={submitManual}>{busy ? 'Checking…' : 'Link wallet'}</button>
          <Notice tone="info">The message expires in 10 minutes.</Notice>
        </>
      )}
      <InlineError>{err}</InlineError>
      <button type="button" className="text-[13px] text-[var(--muted)] hover:text-white" onClick={onDone}>Cancel</button>
    </div>
  );
}
