'use client';
import { useState } from 'react';
import { toMicro } from '@okxmoney/shared';
import { AmountInput } from '@/components/app/AmountInput';
import { RecipientLookup, recipientBody, recipientKey, recipientLabel, type SelectedRecipient } from '@/components/app/RecipientLookup';
import { ShareSheet } from '@/components/app/ShareSheet';
import { Avatar, Card, CopyRow, EmptyState, ErrorState, InlineError, MobileSubtitle, Notice, PageHeader, SectionTitle, SkeletonRows, StatusChip, Tabs, TextField, useToast } from '@/components/app/primitives';
import { IconBack, IconCheck, IconClose, IconRequest, IconUsers, IconPlus } from '@/components/app/icons';
import { api } from '@/lib/api';
import { mutate, useApi } from '@/lib/hooks';
import { asList, origin, parseAmount, relTime, toAmountString, usd } from '@/lib/format';

type Tab = 'request' | 'split' | 'list';

function shareUrlOf(r: any): string | null {
  if (!r) return null;
  if (r.shareUrl) return r.shareUrl;
  if (r.share_url) return r.share_url;
  if (r.shareToken) return `${origin()}/r/${r.shareToken}`;
  return null;
}

export default function RequestPage() {
  const [tab, setTab] = useState<Tab>('request');
  return (
    <div className="mx-auto max-w-[640px]">
      <PageHeader title="Request" subtitle="Ask anyone for money by their username, or split a bill." />
      <MobileSubtitle>Ask anyone for money by their username, or split a bill.</MobileSubtitle>
      <Tabs value={tab} onChange={setTab} className="mb-6" items={[{ value: 'request', label: 'Request' }, { value: 'split', label: 'Split bill' }, { value: 'list', label: 'Your requests' }]} />
      {tab === 'request' && <RequestOne />}
      {tab === 'split' && <SplitBill />}
      {tab === 'list' && <RequestList />}
    </div>
  );
}

function RequestOne() {
  const [from, setFrom] = useState<SelectedRecipient | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<any>(null);
  const [share, setShare] = useState(false);
  const amt = toAmountString(amount);

  const submit = async () => {
    if (!from || !amt) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api('/v1/requests', { method: 'POST', body: { to: recipientBody(from), amount: amt, note: note.trim() || undefined } });
      setCreated(r);
      mutate('/v1/requests');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not create request');
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    const url = shareUrlOf(created);
    return (
      <div className="flex flex-col items-center gap-4 py-4 text-center">
        <span className="sm-pop grid h-14 w-14 place-items-center rounded-full bg-[var(--success)] text-[var(--ink)]"><IconCheck size={26} /></span>
        <h2 className="text-xl font-semibold">Request sent</h2>
        <p className="text-[var(--muted)]">We asked {from ? recipientLabel(from) : 'them'} for <span className="mono text-white">{usd(amt)}</span>. They&apos;ll see it in Okxmoney, or you can send them the link.</p>
        {url && <div className="w-full"><CopyRow value={url} label="Request link" /></div>}
        <div className="flex w-full flex-col gap-2 sm:flex-row">
          {url && <button type="button" className="btn btn-primary flex-1" onClick={() => setShare(true)}>Share link</button>}
          <button type="button" className="btn btn-ghost flex-1" onClick={() => { setCreated(null); setFrom(null); setAmount(''); setNote(''); }}>New request</button>
        </div>
        {url && <ShareSheet open={share} onClose={() => setShare(false)} url={url} title="Share request" text={`Can you send me ${usd(amt)} on Okxmoney?`} />}
      </div>
    );
  }

  if (!from) return <RecipientLookup onSelect={setFrom} autoFocus placeholder="Who should pay you?" confirmLabel={(r) => `Request from ${recipientLabel(r)}`} />;

  return (
    <div className="flex flex-col gap-5">
      <button type="button" onClick={() => setFrom(null)} className="flex items-center gap-1 self-start text-sm text-[var(--muted)] hover:text-white"><IconBack size={16} /> Change person</button>
      <div className="card flex items-center gap-3 p-4">
        {from.kind === 'profile' ? <Avatar src={from.match.avatarUrl} name={from.match.displayName} platform={from.match.platform} size={44} /> : <Avatar name="#" platform="whatsapp" size={44} />}
        <div><p className="font-semibold">{from.kind === 'profile' ? from.match.displayName : from.phone}</p><p className="text-[13px] text-[var(--muted)]">{recipientLabel(from)}</p></div>
      </div>
      <Card><AmountInput value={amount} onChange={setAmount} label="Amount to request" autoFocus /></Card>
      <TextField label="Note (optional)" placeholder="Dinner on Friday" maxLength={280} value={note} onChange={(e) => setNote(e.target.value)} />
      <InlineError>{err}</InlineError>
      <button type="button" className="btn btn-primary btn-lg w-full" disabled={!amt || parseAmount(amt) < toMicro('1') || busy} onClick={submit}>{busy ? 'Sending…' : `Request ${amt ? usd(amt) : ''}`}</button>
    </div>
  );
}

interface Person { r: SelectedRecipient; amount: string }

function SplitBill() {
  const [title, setTitle] = useState('');
  const [total, setTotal] = useState('');
  const [mode, setMode] = useState<'even' | 'custom'>('even');
  const [people, setPeople] = useState<Person[]>([]);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<any>(null);
  const toast = useToast();

  const totalStr = toAmountString(total);
  const totalMicro = totalStr ? parseAmount(totalStr) : 0n;
  // Even split includes you, exactly as the API computes it: total / (people + 1) in micro-units,
  // remainder micro-units go to the first share (yours), so everyone else gets the floor.
  const evenShares = (() => {
    if (!people.length || totalMicro === 0n) return people.map(() => 0n);
    const each = totalMicro / BigInt(people.length + 1);
    return people.map(() => each);
  })();
  const customSum = people.reduce((s, p) => s + (toAmountString(p.amount) ? parseAmount(toAmountString(p.amount)!) : 0n), 0n);
  const valid = !!title.trim() && totalMicro > 0n && people.length > 0 && (mode === 'even' || (customSum > 0n && customSum <= totalMicro && people.every((p) => toAmountString(p.amount))));

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = {
        title: title.trim(),
        total: totalStr,
        mode: mode === 'custom' ? 'CUSTOM' : 'EVEN',
        // EVEN: the API computes the shares; CUSTOM: each person's amount is required.
        people: people.map((p) => ({ to: recipientBody(p.r), ...(mode === 'custom' ? { amount: toAmountString(p.amount) } : {}) })),
      };
      const r = await api('/v1/requests/split', { method: 'POST', body });
      setDone(r);
      toast(`Sent ${people.length} request${people.length > 1 ? 's' : ''}`, 'success');
      mutate('/v1/requests');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not split the bill');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    const reqs = asList<any>(done, 'requests');
    return (
      <div className="flex flex-col gap-4">
        <Notice tone="success">Requests sent for &ldquo;{title}&rdquo;. Everyone can pay from the app or their link.</Notice>
        {reqs.map((r: any, i: number) => { const u = shareUrlOf(r); return u ? <CopyRow key={r.id ?? i} value={u} label={r.to?.handle ? (r.to.platform === 'whatsapp' ? r.to.handle : `@${r.to.handle}`) : `Person ${i + 1}`} /> : null; })}
        <button type="button" className="btn btn-ghost" onClick={() => { setDone(null); setPeople([]); setTitle(''); setTotal(''); }}>Split another bill</button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="What's it for?" placeholder="Dinner at Lola's" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
        <TextField label="Total bill" inputMode="decimal" placeholder="120.00" className="mono" value={total} onChange={(e) => setTotal(e.target.value.replace(/[^\d.]/g, ''))} />
      </div>
      <Tabs value={mode} onChange={setMode} size="sm" items={[{ value: 'even', label: 'Split evenly' }, { value: 'custom', label: 'Custom amounts' }]} />
      <Card pad={false} className="p-3">
        <SectionTitle>People ({people.length})</SectionTitle>
        {people.length === 0 && !adding && <EmptyState icon={<IconUsers />} title="Add who's splitting" body="Search anyone by username or phone. You count as one share in an even split." />}
        <ul className="flex flex-col">
          {people.map((p, i) => (
            <li key={recipientKey(p.r)} className="flex items-center gap-3 rounded-xl px-2 py-2.5">
              {p.r.kind === 'profile' ? <Avatar src={p.r.match.avatarUrl} name={p.r.match.displayName} platform={p.r.match.platform} size={36} /> : <Avatar name="#" platform="whatsapp" size={36} />}
              <span className="min-w-0 flex-1 truncate text-[15px]">{recipientLabel(p.r)}</span>
              {mode === 'even' ? (
                <span className="mono text-[15px]">{usd(evenShares[i] ?? 0n)}</span>
              ) : (
                <input aria-label={`Amount for ${recipientLabel(p.r)}`} inputMode="decimal" placeholder="0.00" className="input mono !h-10 !w-28 text-right" value={p.amount} onChange={(e) => setPeople((s) => s.map((x, j) => (j === i ? { ...x, amount: e.target.value.replace(/[^\d.]/g, '') } : x)))} />
              )}
              <button type="button" className="icon-btn !h-8 !w-8" aria-label={`Remove ${recipientLabel(p.r)}`} onClick={() => setPeople((s) => s.filter((_, j) => j !== i))}><IconClose size={14} /></button>
            </li>
          ))}
        </ul>
        {adding ? (
          <div className="mt-2 px-1">
            <RecipientLookup compact autoFocus placeholder="Add a username or phone" confirmLabel={() => 'Add'} onSelect={(r) => {
              if (!people.some((p) => recipientKey(p.r) === recipientKey(r))) setPeople((s) => [...s, { r, amount: '' }]);
              setAdding(false);
            }} />
            <button type="button" className="mt-2 text-[13px] text-[var(--muted)] hover:text-white" onClick={() => setAdding(false)}>Done adding</button>
          </div>
        ) : (
          <button type="button" className="btn btn-ghost mt-2 w-full !gap-2" onClick={() => setAdding(true)}><IconPlus size={16} /> Add person</button>
        )}
      </Card>
      {mode === 'even' && people.length > 0 && totalMicro > 0n && <p className="text-sm text-[var(--muted)]">Your share: <span className="mono text-white">{usd(totalMicro - evenShares.reduce((a, b) => a + b, 0n))}</span></p>}
      {mode === 'custom' && people.length > 0 && <p className="text-sm text-[var(--muted)]">Requested <span className="mono text-white">{usd(customSum)}</span> of <span className="mono">{usd(totalMicro)}</span>{customSum > totalMicro && <span className="text-[var(--error)]"> (more than the bill)</span>}</p>}
      <InlineError>{err}</InlineError>
      <button type="button" className="btn btn-primary btn-lg w-full" disabled={!valid || busy} onClick={submit}>{busy ? 'Sending…' : `Send ${people.length || ''} request${people.length === 1 ? '' : 's'}`}</button>
    </div>
  );
}

function RequestList() {
  const q = useApi<any>('/v1/requests');
  const toast = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const incoming = q.data?.incoming ? asList<any>(q.data.incoming) : asList<any>(q.data).filter((r) => r.direction === 'incoming');
  const outgoing = q.data?.outgoing ? asList<any>(q.data.outgoing) : asList<any>(q.data).filter((r) => r.direction !== 'incoming');

  const act = async (id: string, action: 'pay' | 'decline') => {
    setBusyId(id);
    try {
      await api(`/v1/requests/${id}/${action}`, { method: 'POST', body: {}, idempotent: action === 'pay' });
      toast(action === 'pay' ? 'Paid' : 'Declined', action === 'pay' ? 'success' : 'info');
      mutate('/v1/requests');
      mutate('/v1/me');
      mutate('/v1/activity');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (q.loading) return <SkeletonRows n={4} />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.reload} />;
  if (!incoming.length && !outgoing.length) return <EmptyState icon={<IconRequest />} title="No requests yet" body="Requests you send or get will show up here." />;

  const row = (r: any, dir: 'in' | 'out') => {
    const who = dir === 'in' ? r.requester ?? r.from : r.payer ?? r.to;
    const status = (r.status ?? 'PENDING').toLowerCase();
    const url = shareUrlOf(r);
    return (
      <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-xl px-2 py-3">
        <Avatar src={who?.avatarUrl} name={who?.displayName ?? who?.handle ?? r.payerHandle} platform={who?.platform ?? r.payerPlatform} size={40} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium">{dir === 'in' ? `@${who?.handle ?? 'someone'} asked you` : `You asked @${who?.handle ?? r.payerHandle ?? 'someone'}`}</p>
          <p className="truncate text-[13px] text-[var(--muted-2)]">{r.note ? `${r.note} · ` : ''}{relTime(r.createdAt)}</p>
        </div>
        <span className="mono text-[15px]">{usd(r.amount)}</span>
        {status === 'pending' && dir === 'in' ? (
          <div className="flex w-full gap-2 sm:w-auto">
            <button type="button" className="btn btn-primary !h-9 flex-1 !px-4" disabled={busyId === r.id} onClick={() => act(r.id, 'pay')}>Pay</button>
            <button type="button" className="btn btn-ghost !h-9 flex-1 !px-4" disabled={busyId === r.id} onClick={() => act(r.id, 'decline')}>Decline</button>
          </div>
        ) : status === 'pending' && url ? (
          <CopyRowSmall url={url} />
        ) : (
          <StatusChip status={status} />
        )}
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      {incoming.length > 0 && <section><SectionTitle>Asked of you</SectionTitle><Card pad={false} className="p-2"><ul>{incoming.map((r) => row(r, 'in'))}</ul></Card></section>}
      {outgoing.length > 0 && <section><SectionTitle>You asked</SectionTitle><Card pad={false} className="p-2"><ul>{outgoing.map((r) => row(r, 'out'))}</ul></Card></section>}
    </div>
  );
}

function CopyRowSmall({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn-ghost !h-9 !px-3 text-[13px]" onClick={() => setOpen(true)}>Share</button>
      <ShareSheet open={open} onClose={() => setOpen(false)} url={url} title="Share request" />
    </>
  );
}

