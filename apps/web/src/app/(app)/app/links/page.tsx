'use client';
import { useState } from 'react';
import { Logo } from '@/components/ui/Logo';
import { useShell } from '@/components/app/AppShell';
import { Qr } from '@/components/app/Qr';
import { ConfirmSheet, Sheet } from '@/components/app/Sheet';
import { ShareSheet } from '@/components/app/ShareSheet';
import { Avatar, Card, CopyButton, CopyRow, EmptyState, ErrorState, InlineError, MobileSubtitle, PageHeader, SectionTitle, SkeletonRows, StatusChip, Tabs, TextField, useToast } from '@/components/app/primitives';
import { IconExternal, IconLink, IconQr, IconTrash, IconEye } from '@/components/app/icons';
import { api } from '@/lib/api';
import { mutate, useApi } from '@/lib/hooks';
import { asList, dateTime, origin, toAmountString, usd } from '@/lib/format';

type LinkType = 'FIXED' | 'OPEN' | 'TIP';

function linkUrl(l: any, handle: string): string {
  if (l.url) return l.url;
  if (l.type === 'TIP') return `${origin()}/tip/${handle}`;
  return `${origin()}/l/${l.slug}`;
}

export default function LinksPage() {
  const [tab, setTab] = useState<'links' | 'button'>('links');
  return (
    <div>
      <PageHeader title="Pay Links" subtitle="Links and buttons anyone can pay you through." />
      <MobileSubtitle>Links and buttons anyone can pay you through.</MobileSubtitle>
      <Tabs value={tab} onChange={setTab} className="mb-6" items={[{ value: 'links', label: 'Payment links' }, { value: 'button', label: 'Checkout button' }]} />
      {tab === 'links' ? <LinksTab /> : <ButtonBuilder />}
    </div>
  );
}

function LinksTab() {
  const { me } = useShell();
  const q = useApi<any>('/v1/payment-links');
  const links = asList<any>(q.data, 'links');
  const [qr, setQr] = useState<string | null>(null);
  const [share, setShare] = useState<string | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [del, setDel] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const remove = async () => {
    setBusy(true);
    try {
      await api(`/v1/payment-links/${del.id}`, { method: 'DELETE' });
      mutate('/v1/payment-links');
      toast('Link turned off', 'info');
      setDel(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <CreateLink />
      <section>
        <SectionTitle>Your links</SectionTitle>
        <div className="flex flex-col gap-3">
          {q.loading && <Card><SkeletonRows n={3} /></Card>}
          {q.error && !q.loading && <Card><ErrorState error={q.error} onRetry={q.reload} /></Card>}
          {!q.loading && !q.error && links.length === 0 && <Card><EmptyState icon={<IconLink />} title="No links yet" body="Make a link for a fixed price, let people choose, or add a Tip me link to your bio." /></Card>}
          {links.map((l) => {
            const url = linkUrl(l, me.user.primaryHandle);
            const expired = l.expiresAt && new Date(l.expiresAt).getTime() < Date.now();
            return (
              <Card key={l.id} className="flex flex-col gap-3 !p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold">{l.type === 'TIP' ? 'Tip me' : l.type === 'FIXED' ? usd(l.amount) : 'Any amount'}{l.note ? <span className="font-normal text-[var(--muted)]"> · {l.note}</span> : null}</p>
                    <p className="mono truncate text-[13px] text-[var(--muted)]">{url.replace(/^https?:\/\//, '')}</p>
                  </div>
                  <StatusChip status={l.active === false ? 'cancelled' : expired ? 'expired' : 'active'} />
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <Stat label="Views" value={String(l.views ?? 0)} />
                  <Stat label="Payments" value={String(l.paymentsCount ?? 0)} />
                  <Stat label="Received" value={usd(l.totalReceived ?? 0)} />
                </div>
                {l.expiresAt && <p className="text-[12px] text-[var(--muted-2)]">{expired ? 'Expired' : 'Expires'} {dateTime(l.expiresAt)}</p>}
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={url} small label="Copy link" />
                  <button type="button" className="btn btn-ghost !h-9 !gap-2 !px-3 text-[13px]" onClick={() => setQr(url)}><IconQr size={16} /> QR</button>
                  <button type="button" className="btn btn-ghost !h-9 !gap-2 !px-3 text-[13px]" onClick={() => setPreview(l)}><IconEye size={16} /> Preview</button>
                  <button type="button" className="btn btn-ghost !h-9 !px-3 text-[13px]" onClick={() => setShare(url)}>Share</button>
                  <button type="button" className="icon-btn !h-9 !w-9" aria-label="Turn off link" onClick={() => setDel(l)}><IconTrash size={16} /></button>
                </div>
              </Card>
            );
          })}
        </div>
      </section>
      <Sheet open={!!qr} onClose={() => setQr(null)} title="QR code">
        {qr && <div className="flex flex-col items-center gap-4 pb-4"><Qr value={qr} size={220} label={qr.replace(/^https?:\/\//, '')} /><CopyButton text={qr} label="Copy link" /></div>}
      </Sheet>
      <ShareSheet open={!!share} onClose={() => setShare(null)} url={share ?? ''} title="Share link" />
      <Sheet open={!!preview} onClose={() => setPreview(null)} title="Preview">
        {preview && <LinkPreview l={preview} url={linkUrl(preview, me.user.primaryHandle)} />}
      </Sheet>
      <ConfirmSheet open={!!del} onClose={() => setDel(null)} title="Turn off this link?" body="People who open it will see that it's no longer active." confirmLabel="Turn off" danger busy={busy} onConfirm={remove} />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] px-2 py-2"><p className="mono text-[15px]">{value}</p><p className="text-[11px] text-[var(--muted-2)]">{label}</p></div>;
}

function LinkPreview({ l, url }: { l: any; url: string }) {
  const { me } = useShell();
  const sugg: string[] = (l.suggestedAmounts?.length ? l.suggestedAmounts : ['3', '5', '10']).map(String);
  return (
    <div className="flex flex-col gap-4 pb-4">
      <div className="card mx-auto flex w-full max-w-[360px] flex-col items-center gap-3 p-6 text-center">
        <Logo size={22} />
        <Avatar src={me.user.avatarUrl} name={me.user.displayName} size={64} />
        <p className="text-lg font-semibold">{l.type === 'TIP' ? `Tip @${me.user.primaryHandle}` : `Pay @${me.user.primaryHandle}`}</p>
        {l.note && <p className="text-sm text-[var(--muted)]">{l.note}</p>}
        {l.type === 'FIXED' ? <p className="mono text-3xl">{usd(l.amount)}</p> : (
          <div className="flex flex-wrap justify-center gap-2">{sugg.map((s) => <span key={s} className="btn btn-ghost mono !h-9 !px-4">{usd(s)}</span>)}</div>
        )}
        <span className="btn btn-primary w-full">Pay with Okxmoney</span>
      </div>
      <a href={url} target="_blank" rel="noopener noreferrer" className="btn btn-ghost !gap-2"><IconExternal size={16} /> Open the real page</a>
    </div>
  );
}

function CreateLink() {
  const [type, setType] = useState<LinkType>('FIXED');
  const [amount, setAmount] = useState('');
  const [suggested, setSuggested] = useState('3, 5, 10');
  const [note, setNote] = useState('');
  const [expiry, setExpiry] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const body: Record<string, unknown> = { type };
    if (type === 'FIXED') {
      const a = toAmountString(amount);
      if (!a || Number(a) < 1) { setErr('Enter an amount of at least $1'); return; }
      body.amount = a;
    } else {
      const s = suggested.split(/[,\s]+/).filter(Boolean).map((x) => toAmountString(x));
      if (s.some((x) => !x)) { setErr('Suggested amounts should look like 3, 5, 10'); return; }
      if (s.length) body.suggestedAmounts = s.slice(0, 6);
    }
    if (note.trim()) body.note = note.trim();
    if (expiry) {
      const d = new Date(`${expiry}T23:59:59`);
      if (d.getTime() < Date.now()) { setErr('Pick a future expiry date'); return; }
      body.expiresAt = d.toISOString();
    }
    setBusy(true);
    try {
      await api('/v1/payment-links', { method: 'POST', body });
      mutate('/v1/payment-links');
      toast('Link created', 'success');
      setAmount('');
      setNote('');
      setExpiry('');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not create link');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card as="form" onSubmit={submit} className="flex h-fit flex-col gap-4">
      <h2 className="text-lg font-semibold">New link</h2>
      <div role="radiogroup" aria-label="Link type" className="grid grid-cols-3 gap-2">
        {([['FIXED', 'Fixed amount'], ['OPEN', 'Any amount'], ['TIP', 'Tip me']] as const).map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={type === v} onClick={() => setType(v)} className="sm-radio-card h-11 text-[13px] font-medium">{l}</button>
        ))}
      </div>
      {type === 'FIXED' ? (
        <TextField label="Amount" inputMode="decimal" className="mono" placeholder="25.00" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} />
      ) : (
        <TextField label="Suggested amounts" hint={type === 'TIP' ? 'Shown as quick buttons on okxmoney.ink/tip/you' : 'Quick picks; people can still type any amount'} className="mono" value={suggested} onChange={(e) => setSuggested(e.target.value)} />
      )}
      <TextField label="Note (optional)" placeholder={type === 'TIP' ? 'Thanks for watching!' : 'Design consult, 1 hour'} maxLength={280} value={note} onChange={(e) => setNote(e.target.value)} />
      <TextField label="Expires (optional)" type="date" min={new Date().toISOString().slice(0, 10)} value={expiry} onChange={(e) => setExpiry(e.target.value)} />
      <InlineError>{err}</InlineError>
      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create link'}</button>
    </Card>
  );
}

function ButtonBuilder() {
  const { me } = useShell();
  const [amount, setAmount] = useState('5');
  const [description, setDescription] = useState('Tip');
  const [checkout, setCheckout] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const amt = toAmountString(amount);
  const ident = me.identities?.find((i) => i.isPrimary) ?? me.identities?.[0];
  const to = `${ident?.platform ?? 'okxmoney'}:${ident?.handle ?? me.user.primaryHandle}`;
  const snippet = `<script src="${origin()}/embed.js" data-okxmoney-button data-to="${to}" data-amount="${amt ?? '5'}"></script>`;
  const hosted = checkout ? `${origin()}/pay/${checkout.id}` : null;

  const create = async () => {
    if (!amt) { setErr('Enter an amount'); return; }
    setBusy(true);
    setErr(null);
    try {
      const r = await api('/v1/checkouts', { method: 'POST', body: { amount: amt, currency: 'USDC', description: description || 'Payment', successUrl: `${origin()}/app/links?paid=1`, cancelUrl: `${origin()}/app/links` } });
      setCheckout(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create checkout');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card className="flex h-fit flex-col gap-4">
        <h2 className="text-lg font-semibold">Pay with Okxmoney button</h2>
        <p className="text-sm text-[var(--muted)]">Drop it on any site. Buyers type their username and approve in their Okxmoney app.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <TextField label="Amount" inputMode="decimal" className="mono" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^\d.]/g, '')); setCheckout(null); }} />
          <TextField label="Description" value={description} maxLength={280} onChange={(e) => { setDescription(e.target.value); setCheckout(null); }} />
        </div>
        <div>
          <p className="mb-1.5 text-[13px] font-medium text-[var(--text-2)]">Embed snippet</p>
          <pre className="sm-code whitespace-pre-wrap break-all">{snippet}</pre>
          <div className="mt-2"><CopyButton text={snippet} small label="Copy snippet" /></div>
        </div>
        <InlineError>{err}</InlineError>
        <button type="button" className="btn btn-primary" onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create hosted checkout link'}</button>
      </Card>
      <Card className="flex flex-col items-center gap-4 text-center">
        <SectionTitle>Preview</SectionTitle>
        <button type="button" className="btn btn-primary !gap-2" tabIndex={-1} aria-hidden><Logo size={18} /> Tip with Okxmoney · <span className="mono">{usd(amt ?? '0')}</span></button>
        {hosted ? (
          <>
            <Qr value={hosted} size={180} label="Scan to pay" />
            <div className="w-full text-left"><CopyRow value={hosted} label="Hosted checkout" /></div>
            <a href={hosted} target="_blank" rel="noopener noreferrer" className="btn btn-ghost !gap-2"><IconExternal size={16} /> Open checkout</a>
          </>
        ) : (
          <p className="text-sm text-[var(--muted)]">Create a hosted link to get a QR code you can print or show at the till.</p>
        )}
      </Card>
    </div>
  );
}
