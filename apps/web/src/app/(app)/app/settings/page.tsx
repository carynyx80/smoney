'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { LINKABLE_PLATFORMS, PLATFORM_LABEL, normalisePhone, type Platform } from '@okxmoney/shared';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { useShell } from '@/components/app/AppShell';
import { Sheet } from '@/components/app/Sheet';
import { COUNTRIES } from '@/components/app/countries';
import { Avatar, Card, CopyRow, InlineError, MobileSubtitle, Notice, PageHeader, SectionTitle, SelectField, SkeletonRows, StatusChip, TextField, Toggle, useToast, ErrorState } from '@/components/app/primitives';
import { api } from '@/lib/api';
import { LinkedWallets } from '@/components/app/LinkedWallets';
import { kycLevel, mutate, refreshSession, useApi } from '@/lib/hooks';
import { asList, compact, relTime } from '@/lib/format';
import { resetRealtimeToken } from '@/lib/realtime';

export default function SettingsPage() {
  const { me } = useShell();
  return (
    <div className="mx-auto flex max-w-[760px] flex-col gap-6">
      <PageHeader title="Settings" />
      <MobileSubtitle>Profile, linked accounts, privacy and security.</MobileSubtitle>
      <Profile />
      <PaymentAddress />
      <LinkedAccounts />
      {(!me.features || me.features.phone) && <WhatsApp />}
      {me.features?.depositMode === 'direct' && me.features.deposits && <LinkedWallets />}
      <Preferences />
      <Kyc />
      <Sessions />
      <DataAndDanger />
    </div>
  );
}

function Profile() {
  const { me } = useShell();
  const toast = useToast();
  const [displayName, setDisplayName] = useState(me.user.displayName ?? '');
  const [email, setEmail] = useState(me.user.email ?? '');
  const [country, setCountry] = useState(me.user.country ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (displayName.trim().length < 1) { setErr('Enter a name'); return; }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setErr('That email looks wrong'); return; }
    setBusy(true);
    setErr(null);
    try {
      await api('/v1/me', { method: 'PATCH', body: { displayName: displayName.trim(), email: email.trim() || null, country: country || null } });
      mutate('/v1/me');
      toast('Saved', 'success');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not save');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card as="form" onSubmit={save} className="flex flex-col gap-4">
      <SectionTitle>Profile</SectionTitle>
      <div className="flex items-center gap-4">
        <Avatar src={me.user.avatarUrl} name={me.user.displayName} size={56} />
        <div><p className="font-semibold">{me.user.displayName}</p><p className="mono text-sm text-[var(--muted)]">@{me.user.primaryHandle}</p></div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Display name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} autoComplete="name" />
        <TextField label="Email (for receipts, optional)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </div>
      <SelectField label="Country" value={country} onChange={(e) => setCountry(e.target.value)}>
        <option value="">Not set</option>
        {COUNTRIES.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
      </SelectField>
      <InlineError>{err}</InlineError>
      <button type="submit" className="btn btn-primary self-start" disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
    </Card>
  );
}

function PaymentAddress() {
  const { me } = useShell();
  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle>Your payment address</SectionTitle>
      <CopyRow value={`okxmoney.ink/@${me.user.primaryHandle}`} />
      <p className="text-[13px] text-[var(--muted)]">Anyone can pay you with this link or by searching any of your linked handles.</p>
    </Card>
  );
}

function LinkedAccounts() {
  const { me } = useShell();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const ids = (me.identities ?? []).filter((i) => i.platform !== 'whatsapp');
  const linked = new Set(ids.map((i) => i.platform));
  const link = async (p: string) => {
    setBusy(p);
    try {
      const r = await api<any>(`/v1/me/identities/${p}/link`, { method: 'POST', body: {} });
      if (r?.redirectUrl) {
        // Live mode: OAuth link flow. Go through the same-origin proxy so the session cookie is sent
        // (the API's redirectUrl points at the API host, where our first-party cookies don't exist).
        // Refresh first: the access cookie lives 15 minutes and a top-level navigation can't refresh itself.
        await refreshSession();
        window.location.href = `/sm-api/v1/auth/${encodeURIComponent(p)}/start?link=1&redirect=${encodeURIComponent('/app/settings')}`;
        return;
      }
      // Paper mode: linked instantly; the response is the updated /v1/me.
      if (r?.user) mutate((k) => k === '/v1/me', r); else mutate('/v1/me');
      toast(`${PLATFORM_LABEL[p as Platform]} linked`, 'success');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not link', 'error');
    } finally {
      setBusy(null);
    }
  };
  const unlink = async (id: string, label: string) => {
    setBusy(id);
    try {
      await api(`/v1/me/identities/${id}`, { method: 'DELETE' });
      mutate('/v1/me');
      toast(`${label} unlinked`, 'info');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not unlink', 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle>Linked accounts</SectionTitle>
      <p className="text-[13px] text-[var(--muted)]">Each linked account is a way people can find and pay you. You prove it&apos;s yours by signing in to that platform.</p>
      <ul className="flex flex-col">
        {ids.map((i) => (
          <li key={i.id} className="flex items-center gap-3 border-b border-[var(--line)] py-3 last:border-0">
            <Avatar src={i.avatarUrl} name={i.displayName ?? i.handle} platform={i.platform} size={40} />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 font-medium"><span className="mono">@{i.handle}</span> {i.isPrimary && <span className="chip !px-2 !py-0.5 !text-[10px]">Primary</span>}</p>
              <p className="text-[13px] text-[var(--muted)]">{PLATFORM_LABEL[i.platform as Platform] ?? i.platform}{i.followerCount ? ` · ${compact(i.followerCount)} followers` : ''}</p>
            </div>
            <button type="button" className="btn btn-ghost !h-9 !px-3 text-[13px]" disabled={ids.length <= 1 || busy === i.id} title={ids.length <= 1 ? "You can't unlink your only account" : undefined} onClick={() => unlink(i.id, PLATFORM_LABEL[i.platform as Platform] ?? i.platform)}>Unlink</button>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {LINKABLE_PLATFORMS.filter((p) => !linked.has(p) && (!me.features || me.features.signIn.includes(p))).map((p) => (
          <button key={p} type="button" className="btn btn-ghost !h-11 !gap-2 !px-3 text-[13px]" disabled={busy === p} onClick={() => link(p)}>
            <PlatformIcon platform={p} size={16} /> Link {PLATFORM_LABEL[p]}
          </button>
        ))}
      </div>
    </Card>
  );
}

function WhatsApp() {
  const { me, setDevOtp } = useShell();
  const toast = useToast();
  const existing = me.identities?.find((i) => i.platform === 'whatsapp');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [stage, setStage] = useState<'phone' | 'code'>('phone');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const norm = normalisePhone(phone);
  const start = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!norm) { setErr('Include your country code, like +234 801 234 5678'); return; }
    setBusy(true);
    setErr(null);
    try {
      const r = await api<any>('/v1/me/whatsapp/start', { method: 'POST', body: { phone: norm } });
      if (r?.devCode ?? r?.code) setDevOtp(r.devCode ?? r.code);
      setStage('code');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not send code');
    } finally {
      setBusy(false);
    }
  };
  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) { setErr('Enter the 6-digit code'); return; }
    setBusy(true);
    setErr(null);
    try {
      await api('/v1/me/whatsapp/verify', { method: 'POST', body: { phone: norm, code } });
      setDevOtp(null);
      mutate('/v1/me');
      toast('WhatsApp number added', 'success');
      setStage('phone');
      setPhone('');
      setCode('');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'That code did not work');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle>WhatsApp number</SectionTitle>
      {existing && <p className="flex items-center gap-2 text-sm"><PlatformIcon platform="whatsapp" size={16} /> <span className="mono">{existing.handle}</span> <StatusChip status="active" label="Verified" /></p>}
      {stage === 'phone' ? (
        <form onSubmit={start} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1"><TextField label={existing ? 'Change number' : 'Phone number'} type="tel" inputMode="tel" autoComplete="tel" placeholder="+234 801 234 5678" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Send code'}</button>
        </form>
      ) : (
        <form onSubmit={verify} className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="flex-1"><TextField label={`Code sent to ${norm}`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} className="mono tracking-[.3em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus /></div>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Checking…' : 'Verify'}</button>
          <button type="button" className="btn btn-ghost" onClick={() => setStage('phone')}>Back</button>
        </form>
      )}
      <InlineError>{err}</InlineError>
    </Card>
  );
}

function Preferences() {
  const { me } = useShell();
  const toast = useToast();
  const prefs = { push: true, email: false, inApp: true, ...(me.user.notificationPrefs ?? {}) };
  const save = async (patch: Record<string, unknown>) => {
    try {
      await api('/v1/me', { method: 'PATCH', body: patch });
      mutate('/v1/me');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save', 'error');
    }
  };
  return (
    <Card className="flex flex-col">
      <SectionTitle>Notifications and privacy</SectionTitle>
      <Toggle label="Push notifications" checked={!!prefs.push} onChange={(v) => save({ notificationPrefs: { ...prefs, push: v } })} />
      <Toggle label="Email" checked={!!prefs.email} onChange={(v) => save({ notificationPrefs: { ...prefs, email: v } })} />
      <Toggle label="In-app" checked={!!prefs.inApp} onChange={(v) => save({ notificationPrefs: { ...prefs, inApp: v } })} />
      <div className="my-2 h-px bg-[var(--line)]" />
      <Toggle label="Sync contacts from linked accounts" description="Shows people you follow first when you search. Off by default." checked={!!me.user.contactsSyncOptIn} onChange={(v) => save({ contactsSyncOptIn: v })} />
    </Card>
  );
}

function Kyc() {
  const { me } = useShell();
  const q = useApi<any>('/v1/kyc');
  const level = q.data?.level ?? kycLevel(me);
  // API: { level, status: 'not_started' | 'pending' | 'approved' | 'rejected', case }
  const raw = q.data?.status ?? q.data?.case?.status;
  const status = raw === 'not_started' ? null : raw;
  return (
    <Card className="flex items-center justify-between gap-4">
      <div>
        <SectionTitle>ID verification</SectionTitle>
        <p className="text-sm">{level === 'NONE' ? 'Not verified. Only needed for the card and larger cash-outs.' : level === 'FULL' ? 'Fully verified' : 'Verified'}</p>
      </div>
      <StatusChip status={status ? String(status).toLowerCase() : level === 'NONE' ? 'pending' : 'approved'} label={level === 'NONE' && !status ? 'Not started' : undefined} />
    </Card>
  );
}

function Sessions() {
  const q = useApi<any>('/v1/me/sessions');
  const sessions = asList<any>(q.data, 'sessions');
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const out = async (all: boolean) => {
    setBusy(true);
    await api(all ? '/v1/auth/logout-all' : '/v1/auth/logout', { method: 'POST', body: {} }).catch(() => {});
    localStorage.removeItem('sm_access');
    resetRealtimeToken();
    router.replace('/signin');
  };
  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle>Security</SectionTitle>
      {q.loading && <SkeletonRows n={2} />}
      {q.error && <ErrorState error={q.error} onRetry={q.reload} />}
      <ul className="flex flex-col">
        {sessions.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 border-b border-[var(--line)] py-2.5 text-sm last:border-0">
            <div className="min-w-0"><p className="truncate">{s.userAgent ?? s.device ?? 'Browser'}{s.current && <span className="ml-2 text-[11px] text-[var(--accent-b)]">This device</span>}</p><p className="text-[12px] text-[var(--muted-2)]">{s.ip ? `${s.ip} · ` : ''}Signed in {relTime(s.createdAt)}</p></div>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => out(false)}>Sign out</button>
        <button type="button" className="btn btn-ghost text-[var(--error)]" disabled={busy} onClick={() => out(true)}>Sign out everywhere</button>
      </div>
    </Card>
  );
}

function DataAndDanger() {
  const { me } = useShell();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const exportData = async () => {
    try {
      const data = await api('/v1/me/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `okxmoney-export-${me.user.primaryHandle}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Export failed');
    }
  };
  const del = async () => {
    setBusy(true);
    setErr(null);
    try {
      await api('/v1/me', { method: 'DELETE' });
      localStorage.removeItem('sm_access');
      router.replace('/');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not delete');
      setBusy(false);
    }
  };
  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle>Your data</SectionTitle>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" className="btn btn-ghost" onClick={exportData}>Download my data</button>
        <button type="button" className="btn btn-ghost text-[var(--error)]" onClick={() => setOpen(true)}>Delete account</button>
      </div>
      <InlineError>{err}</InlineError>
      <Sheet open={open} onClose={() => setOpen(false)} title="Delete your account?">
        <div className="flex flex-col gap-4 pb-2">
          <Notice tone="error">This can&apos;t be undone. Cash out your balance first. Pending payments you sent will be refunded before deletion.</Notice>
          <TextField label={`Type ${me.user.primaryHandle} to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
          <InlineError>{err}</InlineError>
          <button type="button" className="btn border border-[rgba(255,143,163,.4)] bg-[rgba(255,143,163,.12)] text-[var(--error)]" disabled={confirm !== me.user.primaryHandle || busy} onClick={del}>{busy ? 'Deleting…' : 'Delete my account'}</button>
        </div>
      </Sheet>
    </Card>
  );
}
