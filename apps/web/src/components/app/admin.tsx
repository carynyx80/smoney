'use client';
import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Logo } from '@/components/ui/Logo';
import { api, ApiError } from '@/lib/api';
import { mutate, useApi, useDebounced, useMe } from '@/lib/hooks';
import { asList } from '@/lib/format';
import { ConfirmSheet, Sheet } from './Sheet';
import { Card, EmptyState, ErrorState, Skeleton, SkeletonRows, ToastProvider, cx, useToast } from './primitives';
import { IconBack, IconMore, IconSearch } from './icons';
import { PaperBadge } from './AppShell';
import './app.css';

export const ADMIN_NAV = [
  { href: '/admin', label: 'Overview' },
  { href: '/admin/ledger', label: 'Ledger' },
  { href: '/admin/escrow', label: 'Escrow' },
  { href: '/admin/payments', label: 'Payments' },
  { href: '/admin/providers', label: 'Provider health' },
  { href: '/admin/deposits', label: 'Deposits & sweeps' },
  { href: '/admin/recoveries', label: 'Recovery tickets' },
  { href: '/admin/cashouts', label: 'Cash-outs' },
  { href: '/admin/kyc', label: 'KYC cases' },
  { href: '/admin/risk', label: 'Risk flags' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/airdrop', label: 'Airdrop posts' },
  { href: '/admin/developers', label: 'API keys & webhooks' },
  { href: '/admin/audit', label: 'Audit log' },
];

export function AdminShell({ children }: { children: ReactNode }) {
  return <ToastProvider><AdminInner>{children}</AdminInner></ToastProvider>;
}

function AdminInner({ children }: { children: ReactNode }) {
  const me = useMe();
  const router = useRouter();
  const path = usePathname() ?? '/admin';
  const [menu, setMenu] = useState(false);
  const role = me.data?.user.role;
  const allowed = role === 'ADMIN' || role === 'SUPPORT';

  useEffect(() => {
    if (me.error instanceof ApiError && me.error.status === 401) router.replace(`/signin?next=${encodeURIComponent(path)}`);
    else if (me.data && !allowed) router.replace('/app');
  }, [me.error, me.data, allowed, path, router]);
  useEffect(() => setMenu(false), [path]);

  const current = ADMIN_NAV.slice().sort((a, b) => b.href.length - a.href.length).find((n) => path === n.href || path.startsWith(n.href + '/'));

  const nav = (
    <ul className="flex flex-col gap-0.5">
      {ADMIN_NAV.map((n) => {
        const active = n === current;
        return (
          <li key={n.href}>
            <Link href={n.href} aria-current={active ? 'page' : undefined} className={cx('relative flex h-9 items-center rounded-xl px-3 text-[14px] font-medium', active ? 'bg-white/[.07] text-white' : 'text-[var(--muted)] hover:bg-white/[.04] hover:text-white')}>
              {active && <span className="absolute left-0 top-1/2 h-4 w-[3px] -translate-y-1/2 rounded-r-full" style={{ background: 'var(--accent-grad-diag)' }} aria-hidden />}
              {n.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="min-h-dvh">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[232px] flex-col border-r border-[var(--line)] bg-[var(--surface-0)] lg:flex" aria-label="Admin">
        <div className="flex h-16 items-center gap-2 px-5"><Logo size={24} withWordmark /><span className="mono-label !text-[10px]">Admin</span></div>
        <nav className="no-scrollbar flex-1 overflow-y-auto px-3 py-2">{nav}</nav>
        <div className="border-t border-[var(--line)] p-3"><Link href="/app" className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-[var(--muted)] hover:text-white"><IconBack size={16} /> Back to app</Link></div>
      </aside>
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-[var(--line)] bg-[rgba(0,0,0,.72)] px-4 pt-[env(safe-area-inset-top)] backdrop-blur-[14px] lg:ml-[232px] lg:h-16 lg:px-8">
        <button type="button" className="icon-btn !h-9 !w-9 lg:hidden" aria-label="Admin menu" onClick={() => setMenu(true)}><IconMore size={18} /></button>
        <h1 className="flex-1 truncate text-[17px] font-semibold">{current?.label ?? 'Admin'}</h1>
        {me.data?.paperMode && <PaperBadge />}
        {me.data && <span className="hidden text-[13px] text-[var(--muted)] sm:inline">@{me.data.user.primaryHandle} · {role}</span>}
      </header>
      <main className="mx-auto max-w-[1200px] px-4 pb-16 pt-6 lg:ml-[232px] lg:px-8">
        {me.loading && <Skeleton className="h-64 !rounded-[20px]" />}
        {me.error && !(me.error instanceof ApiError && me.error.status === 401) && <ErrorState error={me.error} onRetry={me.reload} />}
        {me.data && allowed && children}
      </main>
      <Sheet open={menu} onClose={() => setMenu(false)} title="Admin">
        <nav className="pb-4">{nav}</nav>
        <Link href="/app" className="btn btn-ghost mb-4 w-full">Back to app</Link>
      </Sheet>
    </div>
  );
}

/* ---------- Table ---------- */
export interface Col<T> { key: string; label: string; render: (row: T) => ReactNode; className?: string }

export function AdminTable<T extends { id?: string }>({ path, cols, listKey, search, actions, empty = 'Nothing here', toolbar }: { path: string; cols: Col<T>[]; listKey?: string; search?: boolean; actions?: (row: T) => ReactNode; empty?: string; toolbar?: ReactNode }) {
  const [q, setQ] = useState('');
  const dq = useDebounced(q.trim(), 300);
  const full = search && dq ? `${path}${path.includes('?') ? '&' : '?'}q=${encodeURIComponent(dq)}` : path;
  const r = useApi<any>(full);
  const rows = asList<T>(r.data, listKey);
  return (
    <div className="flex flex-col gap-3">
      {(search || toolbar) && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {search && (
            <div className="relative flex-1">
              <IconSearch size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--muted-2)]" />
              <input className="input !h-11 !pl-10" type="search" placeholder="Search by handle, id, hash…" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          )}
          {toolbar}
        </div>
      )}
      <Card pad={false} className="overflow-x-auto">
        {r.loading && <div className="p-5"><SkeletonRows n={6} /></div>}
        {r.error && !r.loading && <ErrorState error={r.error} onRetry={r.reload} />}
        {!r.loading && !r.error && rows.length === 0 && <EmptyState title={empty} />}
        {rows.length > 0 && (
          <table className="sm-table">
            <thead><tr>{cols.map((c) => <th key={c.key} className={c.className}>{c.label}</th>)}{actions && <th className="text-right">Actions</th>}</tr></thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.id ?? i}>
                  {cols.map((c) => <td key={c.key} className={c.className}>{c.render(row)}</td>)}
                  {actions && <td className="text-right"><div className="flex justify-end gap-1.5">{actions(row)}</div></td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

/* ---------- Reason-gated action ---------- */
export function ActionButton({ label, title, path, body, danger, revalidate, method = 'POST', children }: { label: string; title?: string; path: string; body?: Record<string, unknown>; danger?: boolean; revalidate: string | string[]; method?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const run = async (reason: string) => {
    setBusy(true);
    setErr(null);
    try {
      await api(path, { method, body: { ...(body ?? {}), reason } });
      for (const k of Array.isArray(revalidate) ? revalidate : [revalidate]) mutate(k);
      toast(`${label}: done`, 'success');
      setOpen(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className={cx('btn btn-ghost !h-8 !px-3 text-[12px]', danger && 'text-[var(--error)]')} onClick={() => setOpen(true)}>{label}</button>
      <ConfirmSheet open={open} onClose={() => setOpen(false)} title={title ?? `${label}?`} body={children} confirmLabel={label} danger={danger} requireReason busy={busy} error={err} onConfirm={run} />
    </>
  );
}

export function Metric({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'warn' | 'error' | 'ok' }) {
  return (
    <Card className="!p-4">
      <p className="text-[12px] text-[var(--muted-2)]">{label}</p>
      <p className={cx('mono mt-1 truncate text-2xl', tone === 'warn' && 'text-[var(--warning)]', tone === 'error' && 'text-[var(--error)]', tone === 'ok' && 'text-[var(--success)]')}>{value}</p>
      {sub && <p className="mt-0.5 text-[12px] text-[var(--muted)]">{sub}</p>}
    </Card>
  );
}

export function Mono({ children, title }: { children: ReactNode; title?: string }) {
  return <span className="mono text-[13px]" title={title}>{children}</span>;
}
