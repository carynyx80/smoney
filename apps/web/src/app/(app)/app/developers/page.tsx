'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { API_SCOPES, WEBHOOK_EVENTS } from '@okxmoney/shared';
import { ConfirmSheet, Sheet } from '@/components/app/Sheet';
import { Card, CopyButton, CopyRow, EmptyState, ErrorState, InlineError, MobileSubtitle, Notice, PageHeader, SectionTitle, Skeleton, SkeletonRows, StatusChip, TextField, Toggle, useToast, cx } from '@/components/app/primitives';
import { IconCode, IconExternal, IconPlus, IconRefresh, IconTrash } from '@/components/app/icons';
import { api, API_URL } from '@/lib/api';
import { mutate, useApi } from '@/lib/hooks';
import { asList, dateTime, relTime } from '@/lib/format';

const SDK_SNIPPET = `import { Okxmoney } from '@okxmoney/sdk';

const okxmoney = new Okxmoney(process.env.OKXMONEY_API_KEY);

const payment = await okxmoney.payments.create({
  to: { platform: 'tiktok', handle: 'maria.lopez' },
  amount: '25.00',
  note: 'Thanks for the clip',
  idempotencyKey: crypto.randomUUID(),
});
// payment.status: 'completed' | 'pending_claim'`;

export default function DevelopersPage() {
  const [sandbox, setSandbox] = useState(true);
  useEffect(() => { setSandbox(localStorage.getItem('sm_dev_mode') !== 'live'); }, []);
  const setMode = (v: boolean) => { setSandbox(v); localStorage.setItem('sm_dev_mode', v ? 'sandbox' : 'live'); };
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Developers" subtitle="Accept and send payments by username from your own app." actions={<Link href="/docs" className="btn btn-ghost !gap-2"><IconExternal size={16} /> API docs</Link>} />
      <MobileSubtitle>Accept and send payments by username from your own app. <Link href="/docs" className="underline">API docs</Link></MobileSubtitle>
      <Card className="!py-3">
        <Toggle label="Sandbox mode" description={sandbox ? 'Test keys (sm_test_) use fake money on a separate balance with $10,000 to play with.' : 'Live keys (sm_live_) move real balances. Keep them secret.'} checked={sandbox} onChange={setMode} />
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <ApiKeys sandbox={sandbox} />
        <Usage />
      </div>
      <Webhooks sandbox={sandbox} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="flex flex-col gap-3">
          <SectionTitle action={<CopyButton text={SDK_SNIPPET} small />}>JS SDK</SectionTitle>
          <pre className="sm-code">{SDK_SNIPPET}</pre>
          <p className="text-[13px] text-[var(--muted)]">Base URL <span className="mono">{API_URL}/v1</span>. Send <span className="mono">Idempotency-Key</span> on every POST that moves money.</p>
        </Card>
        <TestPayment sandbox={sandbox} />
      </div>
    </div>
  );
}

function ApiKeys({ sandbox }: { sandbox: boolean }) {
  const q = useApi<any>('/v1/api-keys');
  // API key objects carry mode 'test' | 'live'.
  const keys = asList<any>(q.data, 'keys').filter((k) => (String(k.mode).toLowerCase() === 'live') !== sandbox);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['read', 'payments:write']);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<any>(null);
  const toast = useToast();

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scopes.length) { setErr('Pick at least one scope'); return; }
    setBusy(true);
    setErr(null);
    try {
      const r = await api<any>('/v1/api-keys', { method: 'POST', body: { name: name.trim() || 'My key', scopes, mode: sandbox ? 'test' : 'live' } });
      // The full key is returned once, as `key`.
      setCreated(r?.key ?? null);
      mutate('/v1/api-keys');
      setName('');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not create key');
    } finally {
      setBusy(false);
    }
  };

  const doRevoke = async () => {
    setBusy(true);
    try {
      await api(`/v1/api-keys/${revoke.id}`, { method: 'DELETE' });
      mutate('/v1/api-keys');
      toast('Key revoked', 'info');
      setRevoke(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle action={<button type="button" className="btn btn-ghost !h-9 !gap-2 !px-3 text-[13px]" onClick={() => { setCreated(null); setOpen(true); }}><IconPlus size={14} /> New key</button>}>API keys · {sandbox ? 'sandbox' : 'live'}</SectionTitle>
      {q.loading && <SkeletonRows n={2} />}
      {q.error && !q.loading && <ErrorState error={q.error} onRetry={q.reload} />}
      {!q.loading && !q.error && keys.length === 0 && <EmptyState icon={<IconCode />} title="No keys yet" body={`Create a ${sandbox ? 'sandbox' : 'live'} key to call the API.`} />}
      <ul className="flex flex-col">
        {keys.map((k) => (
          <li key={k.id} className="flex items-center gap-3 border-b border-[var(--line)] py-3 last:border-0">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 font-medium">{k.name} {k.revokedAt && <StatusChip status="revoked" />}</p>
              <p className="mono truncate text-[12px] text-[var(--muted)]">{k.prefix}•••• · {(k.scopes ?? []).join(', ')}</p>
              <p className="text-[12px] text-[var(--muted-2)]">Created {relTime(k.createdAt)}{k.lastUsedAt ? ` · used ${relTime(k.lastUsedAt)}` : ' · never used'}</p>
            </div>
            {!k.revokedAt && <button type="button" className="btn btn-ghost !h-9 !px-3 text-[13px] text-[var(--error)]" onClick={() => setRevoke(k)}>Revoke</button>}
          </li>
        ))}
      </ul>
      <Sheet open={open} onClose={() => setOpen(false)} title={created ? 'Your new key' : 'New API key'}>
        {created ? (
          <div className="flex flex-col gap-4 pb-2">
            <Notice tone="warn">Copy it now. For your safety we only show it once.</Notice>
            <CopyRow value={created} />
            <button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>I saved it</button>
          </div>
        ) : (
          <form onSubmit={create} className="flex flex-col gap-4 pb-2">
            <TextField label="Name" placeholder="Production server" value={name} onChange={(e) => setName(e.target.value)} />
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-[13px] font-medium">Scopes</legend>
              {API_SCOPES.map((s) => (
                <label key={s} className="flex items-center gap-3 text-[15px]">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--accent-b)]" checked={scopes.includes(s)} onChange={(e) => setScopes((x) => (e.target.checked ? [...x, s] : x.filter((y) => y !== s)))} />
                  <span className="mono">{s}</span>
                </label>
              ))}
            </fieldset>
            <p className="text-[13px] text-[var(--muted)]">This will be a <strong>{sandbox ? 'sandbox (sm_test_)' : 'live (sm_live_)'}</strong> key. Switch with the toggle above.</p>
            <InlineError>{err}</InlineError>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create key'}</button>
          </form>
        )}
      </Sheet>
      <ConfirmSheet open={!!revoke} onClose={() => setRevoke(null)} title="Revoke this key?" body="Anything using it stops working immediately." confirmLabel="Revoke" danger busy={busy} onConfirm={doRevoke} />
    </Card>
  );
}

function Usage() {
  // API: { totalRequests, keys[], daily: [{ date, apiPayments, volume, deliveries, failedDeliveries }] (14 days), sandboxBalance }
  const q = useApi<any>('/v1/developers/usage');
  const days = asList<any>(q.data, 'daily');
  const val = (d: any) => Number(d.apiPayments ?? 0);
  const max = Math.max(1, ...days.map(val));
  const payments = days.reduce((s, d) => s + val(d), 0);
  const deliveries = days.reduce((s, d) => s + Number(d.deliveries ?? 0), 0);
  const failed = days.reduce((s, d) => s + Number(d.failedDeliveries ?? 0), 0);
  const totalRequests = Number(q.data?.totalRequests ?? 0);
  const W = 300, H = 120, bw = days.length ? W / days.length : W;
  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle>API usage · last {days.length || 14} days</SectionTitle>
      {q.loading ? <Skeleton className="h-[140px]" /> : q.error ? <ErrorState error={q.error} onRetry={q.reload} /> : (
        <>
          <p><span className="mono text-3xl">{payments.toLocaleString()}</span> <span className="text-sm text-[var(--muted)]">API payments</span></p>
          <p className="text-[12px] text-[var(--muted-2)]"><span className="mono">{totalRequests.toLocaleString()}</span> requests all time · <span className="mono">{deliveries.toLocaleString()}</span> webhook deliveries{failed ? <> (<span className="mono">{failed}</span> failed)</> : null}</p>
          {days.length === 0 ? <p className="text-sm text-[var(--muted)]">No calls yet.</p> : (
            <svg viewBox={`0 0 ${W} ${H + 16}`} className="h-[140px] w-full" role="img" aria-label={`API payments per day, ${payments} total`}>
              <defs><linearGradient id="ug" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="var(--accent-b)" /><stop offset="1" stopColor="var(--accent-a)" stopOpacity=".5" /></linearGradient></defs>
              <line x1="0" x2={W} y1={H} y2={H} stroke="var(--line)" />
              {days.map((d, i) => {
                const v = val(d);
                const h = (v / max) * (H - 6);
                return <rect key={d.date ?? i} x={i * bw + bw * 0.15} y={H - h} width={bw * 0.7} height={Math.max(h, v ? 1 : 0)} rx={Math.min(3, bw * 0.3)} fill="url(#ug)"><title>{`${d.date}: ${v} payments, $${d.volume ?? '0.00'}`}</title></rect>;
              })}
              {days.length > 1 && <><text x="0" y={H + 13} fontSize="9" fill="var(--muted-2)" fontFamily="var(--font-mono)">{String(days[0].date ?? '').slice(5)}</text><text x={W} y={H + 13} fontSize="9" fill="var(--muted-2)" textAnchor="end" fontFamily="var(--font-mono)">{String(days[days.length - 1].date ?? '').slice(5)}</text></>}
            </svg>
          )}
        </>
      )}
    </Card>
  );
}

function Webhooks({ sandbox }: { sandbox: boolean }) {
  const q = useApi<any>('/v1/webhooks');
  // Endpoints are per mode ('test' | 'live'), like keys.
  const hooks = asList<any>(q.data, 'webhooks').filter((h) => (String(h.mode).toLowerCase() === 'live') !== sandbox);
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>([...WEBHOOK_EVENTS]);
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [del, setDel] = useState<any>(null);
  const [logFor, setLogFor] = useState<any>(null);
  const toast = useToast();

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try { new URL(url); } catch { setErr('Enter a full URL like https://example.com/webhooks/okxmoney'); return; }
    if (!events.length) { setErr('Pick at least one event'); return; }
    setBusy(true);
    setErr(null);
    try {
      const r = await api<any>('/v1/webhooks', { method: 'POST', body: { url, events, mode: sandbox ? 'test' : 'live' } });
      // The signing secret is returned once, as `secret` (GET /v1/webhooks/:id/secret can reveal it later).
      setSecret(r?.secret ?? null);
      mutate('/v1/webhooks');
      setUrl('');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not add endpoint');
    } finally {
      setBusy(false);
    }
  };

  const test = async (id: string) => {
    try {
      await api(`/v1/webhooks/${id}/test`, { method: 'POST', body: {} });
      toast('Test event sent', 'success');
      mutate(`/v1/webhooks/${id}/deliveries`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await api(`/v1/webhooks/${del.id}`, { method: 'DELETE' });
      mutate('/v1/webhooks');
      setDel(null);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle action={<button type="button" className="btn btn-ghost !h-9 !gap-2 !px-3 text-[13px]" onClick={() => { setSecret(null); setOpen(true); }}><IconPlus size={14} /> Add endpoint</button>}>Webhooks</SectionTitle>
      {q.loading && <SkeletonRows n={2} />}
      {q.error && !q.loading && <ErrorState error={q.error} onRetry={q.reload} />}
      {!q.loading && !q.error && hooks.length === 0 && <EmptyState title="No endpoints" body="We'll POST signed events (Okxmoney-Signature header) to your URL." />}
      <ul className="flex flex-col">
        {hooks.map((h) => (
          <li key={h.id} className="flex flex-col gap-2 border-b border-[var(--line)] py-3 last:border-0 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              <p className="mono truncate text-sm">{h.url}</p>
              <p className="truncate text-[12px] text-[var(--muted-2)]">{(h.events ?? []).join(', ')}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" className="btn btn-ghost !h-9 !px-3 text-[13px]" onClick={() => test(h.id)}>Send test</button>
              <button type="button" className="btn btn-ghost !h-9 !px-3 text-[13px]" onClick={() => setLogFor(h)}>Delivery log</button>
              <button type="button" className="icon-btn !h-9 !w-9" aria-label="Delete endpoint" onClick={() => setDel(h)}><IconTrash size={16} /></button>
            </div>
          </li>
        ))}
      </ul>
      <Sheet open={open} onClose={() => setOpen(false)} title={secret ? 'Signing secret' : 'Add endpoint'}>
        {secret ? (
          <div className="flex flex-col gap-4 pb-2">
            <Notice tone="warn">Copy your signing secret now. We only show it once. Use it to check the Okxmoney-Signature header.</Notice>
            <CopyRow value={secret} />
            <button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>Done</button>
          </div>
        ) : (
          <form onSubmit={add} className="flex flex-col gap-4 pb-2">
            <TextField label="Endpoint URL" type="url" placeholder="https://example.com/webhooks/okxmoney" value={url} onChange={(e) => setUrl(e.target.value)} />
            <fieldset className="grid gap-2 sm:grid-cols-2">
              <legend className="mb-1 text-[13px] font-medium">Events</legend>
              {WEBHOOK_EVENTS.map((ev) => (
                <label key={ev} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--accent-b)]" checked={events.includes(ev)} onChange={(e) => setEvents((x) => (e.target.checked ? [...x, ev] : x.filter((y) => y !== ev)))} />
                  <span className="mono">{ev}</span>
                </label>
              ))}
            </fieldset>
            <InlineError>{err}</InlineError>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Adding…' : 'Add endpoint'}</button>
          </form>
        )}
      </Sheet>
      <Sheet open={!!logFor} onClose={() => setLogFor(null)} title="Delivery log" variant="drawer">
        {logFor && <DeliveryLog id={logFor.id} url={logFor.url} />}
      </Sheet>
      <ConfirmSheet open={!!del} onClose={() => setDel(null)} title="Delete endpoint?" body={del?.url} confirmLabel="Delete" danger busy={busy} onConfirm={remove} />
    </Card>
  );
}

function DeliveryLog({ id, url }: { id: string; url: string }) {
  const q = useApi<any>(`/v1/webhooks/${id}/deliveries`, { refreshInterval: 10_000 });
  const items = asList<any>(q.data, 'deliveries');
  const toast = useToast();
  const resend = async (d: string) => {
    try {
      await api(`/v1/webhook-deliveries/${d}/resend`, { method: 'POST', body: {} });
      toast('Queued for resend', 'success');
      q.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    }
  };
  return (
    <div className="flex flex-col gap-3 pb-4">
      <p className="mono truncate text-[13px] text-[var(--muted)]">{url}</p>
      {q.loading && <SkeletonRows n={4} />}
      {q.error && !q.loading && <ErrorState error={q.error} onRetry={q.reload} />}
      {!q.loading && !q.error && items.length === 0 && <EmptyState title="No deliveries yet" body="Send a test event to see it here." />}
      <ul className="flex flex-col">
        {items.map((d) => (
          <li key={d.id} className="flex items-center gap-3 border-b border-[var(--line)] py-3 last:border-0">
            <div className="min-w-0 flex-1">
              <p className="mono truncate text-sm">{d.eventType}</p>
              <p className="text-[12px] text-[var(--muted-2)]">{dateTime(d.createdAt)} · {d.attempts ?? 1} attempt{(d.attempts ?? 1) === 1 ? '' : 's'}{d.responseCode ? ` · HTTP ${d.responseCode}` : ''}</p>
            </div>
            <StatusChip status={d.status} />
            <button type="button" className={cx('icon-btn !h-8 !w-8')} aria-label="Resend" onClick={() => resend(d.id)}><IconRefresh size={14} /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TestPayment({ sandbox }: { sandbox: boolean }) {
  const [handle, setHandle] = useState('jordanlee');
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api('/v1/developers/test-payment', { method: 'POST', body: { to: { platform: 'x', handle: handle.replace(/^@/, '') }, amount: '1.00' }, idempotent: true });
      setRes(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle>Send test payment</SectionTitle>
      <p className="text-sm text-[var(--muted)]">Sends $1.00 of sandbox money and fires your webhooks. Nothing real moves.</p>
      <TextField label="To (X handle)" value={handle} onChange={(e) => setHandle(e.target.value)} />
      <InlineError>{err}</InlineError>
      <button type="button" className="btn btn-primary" onClick={run} disabled={busy || !sandbox}>{busy ? 'Sending…' : 'Send test payment'}</button>
      {!sandbox && <p className="text-[12px] text-[var(--muted-2)]">Turn on sandbox mode to use this.</p>}
      {res && <pre className="sm-code max-h-64 overflow-auto">{JSON.stringify(res, null, 2)}</pre>}
    </Card>
  );
}
