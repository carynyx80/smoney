'use client';
import { useEffect, useState } from 'react';
import { CARD_REVEAL_SECONDS, COMPLIANCE_NOTE } from '@okxmoney/shared';
import { VirtualCard } from '@/components/ui/VirtualCard';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { useShell } from '@/components/app/AppShell';
import { KycForm } from '@/components/app/KycForm';
import { Sheet } from '@/components/app/Sheet';
import { Card, CopyButton, EmptyState, ErrorState, InlineError, MobileSubtitle, Notice, PageHeader, SectionTitle, Skeleton, SkeletonRows, StatusChip, TextField, Toggle, useToast, cx } from '@/components/app/primitives';
import { IconCard, IconEye, IconEyeOff, IconLock, IconSnow } from '@/components/app/icons';
import { api } from '@/lib/api';
import { mutate, useApi, useCountdown } from '@/lib/hooks';
import { asList, groupPan, relTime, signedUsd, toAmountString, usd } from '@/lib/format';

type Revealed = { pan: string; cvv: string; expMonth: number; expYear: number; hideAt?: string };

function deviceWallet(): 'apple' | 'google' | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent;
  const isApple = /iPhone|iPad|iPod|Macintosh/.test(ua);
  const isSafari = /Safari/.test(ua) && !/Chrome|CriOS|Chromium|Edg|Android|FxiOS/.test(ua);
  if (/iPhone|iPad|iPod/.test(ua) || (isApple && isSafari)) return 'apple';
  if (/Android/.test(ua) || /Chrome|Chromium/.test(ua)) return 'google';
  return null;
}

export default function CardPage() {
  const { me } = useShell();
  if (me.features && !me.features.card) {
    return (
      <div className="mx-auto max-w-[640px]">
        <PageHeader title="Card" subtitle="Spend your balance anywhere cards are accepted." />
        <Card><EmptyState title="Okxmoney Card is coming soon" body="Cards are not available yet. We will let you know when you can get one." /></Card>
      </div>
    );
  }
  return <CardPageInner />;
}

function CardPageInner() {
  const { me } = useShell();
  const q = useApi<any>('/v1/card');
  const [kycOpen, setKycOpen] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [issueErr, setIssueErr] = useState<string | null>(null);
  const toast = useToast();
  const card = q.data?.card;
  const kyc: string = q.data?.kycLevel ?? me.user.kycLevel ?? 'NONE';

  const issue = async () => {
    setIssuing(true);
    setIssueErr(null);
    try {
      await api('/v1/card/issue', { method: 'POST', body: {}, idempotent: true });
      toast('Your card is ready', 'success');
      mutate('/v1/card');
      mutate('/v1/me');
    } catch (e) {
      setIssueErr(e instanceof Error ? e.message : 'Could not issue the card');
    } finally {
      setIssuing(false);
    }
  };

  return (
    <div>
      <PageHeader title="Card" subtitle="A virtual Mastercard that spends your Okxmoney balance." />
      <MobileSubtitle>A virtual Mastercard that spends your Okxmoney balance.</MobileSubtitle>
      {q.loading && <div className="grid gap-6 lg:grid-cols-2"><Skeleton className="aspect-[1.586] !rounded-[20px]" /><Skeleton className="h-72 !rounded-[20px]" /></div>}
      {q.error && !q.loading && <Card><ErrorState error={q.error} onRetry={q.reload} /></Card>}
      {!q.loading && !q.error && !card && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="relative opacity-60"><VirtualCard holder={me.user.displayName} /><div className="absolute inset-0 grid place-items-center"><span className="chip"><IconLock size={14} /> Not issued yet</span></div></div>
          <Card className="flex flex-col gap-4">
            <h2 className="text-xl font-semibold">Get my card</h2>
            <ul className="flex flex-col gap-2 text-sm text-[var(--muted)]">
              <li>Spend your balance anywhere Mastercard works, online and in store.</li>
              <li>Add it to Apple Pay or Google Pay in one tap.</li>
              <li>Freeze it any time. Codes for online checks show up right here, no SMS.</li>
            </ul>
            {kyc === 'NONE' ? (
              <button type="button" className="btn btn-primary btn-lg" onClick={() => setKycOpen(true)}>Get my card<span className="arrow" aria-hidden>→</span></button>
            ) : (
              <button type="button" className="btn btn-primary btn-lg" disabled={issuing} onClick={issue}>{issuing ? 'Issuing…' : 'Issue my card'}</button>
            )}
            <InlineError>{issueErr}</InlineError>
            <p className="text-xs text-[var(--muted-2)]">{me.paperMode ? 'Beta: the ID step is a test form. Use made-up details; nothing is sent to an ID provider.' : 'Takes about 2 minutes. We only ask for ID here, never to send or receive.'}</p>
          </Card>
          <PhysicalCardTile />
        </div>
      )}
      {!q.loading && card && <CardDetail card={card} />}
      <p className="mt-8 text-xs text-[var(--muted-2)]">{COMPLIANCE_NOTE}</p>

      <Sheet open={kycOpen} onClose={() => setKycOpen(false)} title="Verify your identity" wide>
        <KycForm submitLabel="Verify and get my card" onDone={async (res) => {
          const status = String(res?.status ?? res?.case?.status ?? 'APPROVED').toUpperCase();
          if (status === 'REJECTED') { toast("We couldn't verify you. Contact support.", 'error'); return; }
          setKycOpen(false);
          if (status === 'APPROVED') await issue();
          else toast('Thanks. We will let you know when you are verified.', 'info');
        }} />
      </Sheet>
    </div>
  );
}

function CardDetail({ card }: { card: any }) {
  const { me } = useShell();
  const toast = useToast();
  const [revealed, setRevealed] = useState<Revealed | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [freezing, setFreezing] = useState(false);
  const [wallet, setWallet] = useState<'apple' | 'google' | null>(null);
  const [simOpen, setSimOpen] = useState(false);
  const frozen = card.frozen ?? String(card.status).toLowerCase() === 'frozen';
  const left = useCountdown(revealed?.hideAt ?? null);

  useEffect(() => setWallet(deviceWallet()), []);
  useEffect(() => { if (revealed && left === 0) setRevealed(null); }, [left, revealed]);

  const reveal = async () => {
    if (revealed) { setRevealed(null); return; }
    setRevealing(true);
    try {
      const r = await api<Revealed>('/v1/card/reveal', { method: 'POST', body: {} });
      setRevealed({ ...r, hideAt: r.hideAt ?? new Date(Date.now() + CARD_REVEAL_SECONDS * 1000).toISOString() });
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not show details', 'error');
    } finally {
      setRevealing(false);
    }
  };

  const setFrozen = async (v: boolean) => {
    setFreezing(true);
    try {
      await api(`/v1/card/${v ? 'freeze' : 'unfreeze'}`, { method: 'POST', body: {} });
      mutate('/v1/card');
      toast(v ? 'Card frozen' : 'Card unfrozen', 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    } finally {
      setFreezing(false);
    }
  };

  const provision = async (w: 'apple' | 'google') => {
    try {
      await api('/v1/card/provision', { method: 'POST', body: { wallet: w } });
      mutate('/v1/card');
      toast(`Added to ${w === 'apple' ? 'Apple Pay' : 'Google Pay'}`, 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    }
  };

  const exp = revealed ? `${String(revealed.expMonth).padStart(2, '0')}/${String(revealed.expYear).slice(-2)}` : '';

  return (
    <div className="grid gap-6 lg:grid-cols-[1.05fr_1fr]">
      <div className="flex flex-col gap-4">
        <VirtualCard last4={card.last4} holder={me.user.displayName} frozen={frozen} revealed={revealed ? { pan: groupPan(revealed.pan), cvv: revealed.cvv, exp } : null} />
        <div className="flex flex-wrap items-center gap-2">
          <StatusChip status={frozen ? 'frozen' : 'active'} />
          <span className="text-[13px] text-[var(--muted)]">Mastercard ending <span className="mono">{card.last4}</span></span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn btn-ghost !gap-2" onClick={reveal} disabled={revealing} aria-pressed={!!revealed}>
            {revealed ? <IconEyeOff size={18} /> : <IconEye size={18} />} {revealed ? 'Hide details' : revealing ? 'Loading…' : 'Show details'}
          </button>
          <button type="button" className={cx('btn !gap-2', frozen ? 'btn-primary' : 'btn-ghost')} onClick={() => setFrozen(!frozen)} disabled={freezing} aria-pressed={frozen}>
            <IconSnow size={18} /> {frozen ? 'Unfreeze' : 'Freeze'}
          </button>
        </div>
        {revealed && (
          <Card className="flex flex-col gap-3" aria-live="polite">
            <div className="flex items-center justify-between"><p className="mono-label">Card details</p><p className="mono text-[13px] text-[var(--warning)]">Hides in {left}s</p></div>
            <DetailRow label="Card number" value={groupPan(revealed.pan)} copy={revealed.pan} />
            <div className="grid grid-cols-2 gap-3">
              <DetailRow label="Expiry" value={exp} copy={exp} />
              <DetailRow label="CVV" value={revealed.cvv} copy={revealed.cvv} />
            </div>
            <DetailRow label="Name" value={me.user.displayName} copy={me.user.displayName} mono={false} />
          </Card>
        )}
        <div className="flex flex-col gap-2 sm:flex-row">
          {(wallet === 'apple' || wallet === null) && (
            <button type="button" onClick={() => provision('apple')} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-white font-semibold text-black" disabled={card.appleProvisioned} aria-label="Add to Apple Pay">
              <PlatformIcon platform="applepay" size={40} className="text-black" /> {card.appleProvisioned ? 'Added to Apple Pay' : 'Add to Apple Pay'}
            </button>
          )}
          {(wallet === 'google' || wallet === null) && (
            <button type="button" onClick={() => provision('google')} className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--line-strong)] bg-black font-semibold text-white" disabled={card.googleProvisioned} aria-label="Add to Google Pay">
              <PlatformIcon platform="googlepay" size={40} /> {card.googleProvisioned ? 'Added to Google Pay' : 'Add to Google Pay'}
            </button>
          )}
        </div>
        {me.paperMode && (
          <button type="button" className="btn btn-ghost" onClick={() => setSimOpen(true)}>Simulate a purchase</button>
        )}
        <ThreeDsPanel />
      </div>
      <div className="flex flex-col gap-6">
        <Transactions />
        <Limits card={card} />
        <PhysicalCardTile />
      </div>
      <SimulateSheet open={simOpen} onClose={() => setSimOpen(false)} />
    </div>
  );
}

function DetailRow({ label, value, copy, mono = true }: { label: string; value: string; copy: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-[var(--surface-2)] py-1.5 pl-3.5 pr-1.5">
      <div className="min-w-0"><p className="text-[11px] text-[var(--muted-2)]">{label}</p><p className={cx('truncate text-[15px]', mono && 'mono tracking-wide')}>{value}</p></div>
      <CopyButton text={copy} small label="Copy" />
    </div>
  );
}

function ThreeDsPanel() {
  const q = useApi<any>('/v1/card/3ds', { refreshInterval: 15_000 });
  const codes = asList<any>(q.data, 'codes');
  return (
    <Card>
      <SectionTitle>Online purchase codes</SectionTitle>
      {q.loading ? <Skeleton className="h-12" /> : q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : codes.length === 0 ? (
        <p className="text-sm text-[var(--muted)]">When a shop asks to confirm a purchase, the code shows up here. No SMS needed.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {codes.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 rounded-xl border border-[rgba(var(--accent-b-rgb),.35)] bg-[rgba(var(--accent-b-rgb),.06)] px-4 py-3">
              <div><p className="text-[15px] font-medium">{c.merchant}</p><p className="text-[13px] text-[var(--muted)]"><span className="mono">{usd(c.amount)}</span> · expires {relTime(c.expiresAt)}</p></div>
              <p className="mono text-2xl tracking-[.2em]">{c.code}</p>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Transactions() {
  const q = useApi<any>('/v1/card/transactions');
  const txs = asList<any>(q.data, 'transactions');
  return (
    <Card pad={false} className="p-4">
      <SectionTitle>Card transactions</SectionTitle>
      {q.loading && <SkeletonRows n={4} />}
      {q.error && !q.loading && <ErrorState error={q.error} onRetry={q.reload} />}
      {!q.loading && !q.error && txs.length === 0 && <EmptyState icon={<IconCard />} title="No card spending yet" body="Purchases show up here the moment they happen." />}
      <ul className="flex flex-col">
        {txs.map((t) => {
          const st = String(t.status ?? '').toLowerCase();
          return (
            <li key={t.id} className="flex items-center gap-3 border-b border-[var(--line)] py-3 last:border-0">
              <span className="grid h-9 w-9 place-items-center rounded-full border border-[var(--line)] text-sm font-semibold">{String(t.merchant ?? '?').charAt(0)}</span>
              <div className="min-w-0 flex-1"><p className="truncate text-[15px]">{t.merchant}</p><p className="text-[12px] text-[var(--muted-2)]">{relTime(t.createdAt)}{t.declineReason ? ` · ${t.declineReason}` : ''}</p></div>
              <div className="flex flex-col items-end gap-1">
                <span className={cx('mono text-[15px]', st === 'declined' && 'text-[var(--muted-2)] line-through')}>{signedUsd(`-${String(t.amount).replace(/^[-−]/, '')}`)}</span>
                {st !== 'settled' && <StatusChip status={st} />}
              </div>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function limitVal(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v);
}

function Limits({ card }: { card: any }) {
  const l = card.limits ?? {};
  const toast = useToast();
  const [form, setForm] = useState({ perTransaction: limitVal(l.perTransaction), daily: limitVal(l.daily), monthly: limitVal(l.monthly), online: l.online !== false, inStore: l.inStore !== false });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const out: Record<string, unknown> = { online: form.online, inStore: form.inStore };
    for (const k of ['perTransaction', 'daily', 'monthly'] as const) {
      // PUT /v1/card/limits needs all three amounts plus both switches.
      if (!form[k]) { setErr('Fill in all three limits.'); return; }
      const a = toAmountString(form[k]);
      if (!a) { setErr('Limits must be amounts like 500 or 500.00'); return; }
      out[k] = a;
    }
    setBusy(true);
    setErr(null);
    try {
      await api('/v1/card/limits', { method: 'PUT', body: out });
      mutate('/v1/card');
      toast('Limits saved', 'success');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  };
  const set = (k: 'perTransaction' | 'daily' | 'monthly') => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value.replace(/[^\d.]/g, '') }));
  return (
    <Card as="form" onSubmit={save} className="flex flex-col gap-3">
      <SectionTitle>Spending limits</SectionTitle>
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Per purchase" inputMode="decimal" className="mono" placeholder="500" value={form.perTransaction} onChange={set('perTransaction')} />
        <TextField label="Daily" inputMode="decimal" className="mono" placeholder="1000" value={form.daily} onChange={set('daily')} />
        <TextField label="Monthly" inputMode="decimal" className="mono" placeholder="2000" value={form.monthly} onChange={set('monthly')} />
      </div>
      <Toggle label="Online purchases" checked={form.online} onChange={(v) => setForm((f) => ({ ...f, online: v }))} />
      <Toggle label="In-store purchases" checked={form.inStore} onChange={(v) => setForm((f) => ({ ...f, inStore: v }))} />
      <p className="text-xs text-[var(--muted-2)]">Defaults depend on your Token tier. Staking raises them.</p>
      <InlineError>{err}</InlineError>
      <button type="submit" className="btn btn-primary self-start" disabled={busy}>{busy ? 'Saving…' : 'Save limits'}</button>
    </Card>
  );
}

function PhysicalCardTile() {
  const [joined, setJoined] = useState(false);
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    try { await api('/v1/waitlist', { method: 'POST', body: { kind: 'physical_card' } }); setJoined(true); } catch { setJoined(true); } finally { setBusy(false); }
  };
  return (
    <Card className="flex items-center justify-between gap-4">
      <div><p className="font-semibold">Physical card, coming soon</p><p className="text-sm text-[var(--muted)]">Metal Mastercard, same balance.</p></div>
      <button type="button" className="btn btn-ghost !h-10 shrink-0" onClick={join} disabled={joined || busy}>{joined ? "You're on the list" : 'Join waitlist'}</button>
    </Card>
  );
}

function SimulateSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [merchant, setMerchant] = useState('Coffee Lab');
  const [amount, setAmount] = useState('4.80');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    const a = toAmountString(amount);
    if (!a) { setErr('Enter an amount'); return; }
    setBusy(true);
    setErr(null);
    try {
      // API: { approved, reason, transactionId, transaction, threeDs }
      const r = await api<any>('/v1/card/simulate', { method: 'POST', body: { merchant, amount: a } });
      const declined = r?.approved === false;
      toast(declined ? `Declined: ${declineText(r.reason)}` : `Paid ${usd(a)} at ${merchant}`, declined ? 'error' : 'success');
      mutate('/v1/card/transactions');
      mutate('/v1/me');
      mutate('/v1/activity');
      onClose();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title="Simulate a purchase">
      <form onSubmit={run} className="flex flex-col gap-4 pb-2">
        <Notice>Beta only. Makes a fake card purchase against your test balance.</Notice>
        <TextField label="Shop" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
        <TextField label="Amount" inputMode="decimal" className="mono" value={amount} onChange={(e) => setAmount(e.target.value)} />
        <InlineError>{err}</InlineError>
        <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Paying…' : 'Pay with card'}</button>
      </form>
    </Sheet>
  );
}

function declineText(reason?: string | null): string {
  switch (reason) {
    case 'insufficient_funds': return 'not enough balance';
    case 'card_frozen': return 'card is frozen';
    case 'over_transaction_limit': case 'over_daily_limit': case 'over_monthly_limit': return 'over your card limit';
    case 'channel_disabled': return 'this kind of purchase is turned off';
    default: return 'not approved';
  }
}
