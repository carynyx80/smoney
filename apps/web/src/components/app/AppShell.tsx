'use client';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { PLATFORM_LABEL, type Platform } from '@okxmoney/shared';
import { Logo } from '@/components/ui/Logo';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { ApiError } from '@/lib/api';
import { primaryIdentity, refreshSession, useMe, type Me } from '@/lib/hooks';
import { useRealtime } from '@/lib/realtime';
import { Sheet } from './Sheet';
import { NotificationsBell } from './Notifications';
import { Avatar, cx, ErrorState, Skeleton, ToastProvider } from './primitives';
import {
  IconActivity, IconBack, IconBank, IconCard, IconChevron, IconCode, IconHome, IconLink, IconMore, IconPlus, IconRequest, IconSend, IconSettings, IconShield, IconSidebar, IconToken, IconGift,
} from './icons';

export interface NavItem { href: string; label: string; icon: (p: { size?: number }) => ReactNode; admin?: boolean }
export const NAV: NavItem[] = [
  { href: '/app', label: 'Home', icon: IconHome },
  { href: '/app/send', label: 'Send', icon: IconSend },
  { href: '/app/airdrop', label: 'Airdrop', icon: IconGift },
  { href: '/app/request', label: 'Request', icon: IconRequest },
  { href: '/app/card', label: 'Card', icon: IconCard },
  { href: '/app/add', label: 'Add money', icon: IconPlus },
  { href: '/app/cashout', label: 'Cash out', icon: IconBank },
  { href: '/app/activity', label: 'Activity', icon: IconActivity },
  { href: '/app/links', label: 'Pay links', icon: IconLink },
  { href: '/app/developers', label: 'Developers', icon: IconCode },
  { href: '/app/token', label: 'Token', icon: IconToken },
  { href: '/app/settings', label: 'Settings', icon: IconSettings },
  { href: '/admin', label: 'Admin', icon: IconShield, admin: true },
];
const BOTTOM_ALL = ['/app', '/app/send', '/app/airdrop', '/app/activity'];
const BOTTOM_NO_CARD = ['/app', '/app/send', '/app/airdrop', '/app/activity'];

function isActive(path: string, href: string) {
  if (href === '/app') return path === '/app';
  return path === href || path.startsWith(href + '/');
}

/* ---------- Shell context (me + dev OTP banner) ---------- */
interface ShellCtx { me: Me; setDevOtp: (code: string | null) => void }
const Ctx = createContext<ShellCtx | null>(null);
export function useShell() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useShell outside AppShell');
  return c;
}
export function useShellOptional() {
  return useContext(Ctx);
}

export function isStaff(me?: Me) {
  return me?.user.role === 'ADMIN' || me?.user.role === 'SUPPORT';
}

export function PaperBadge() {
  return (
    <span className="chip !py-1 !text-[11px]" title="Beta: every flow uses test money">
      <span className="status-dot" /> Beta · test money only
    </span>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <ShellInner>{children}</ShellInner>
    </ToastProvider>
  );
}

function ShellInner({ children }: { children: ReactNode }) {
  const path = usePathname() ?? '/app';
  const router = useRouter();
  const { data: me, error, reload } = useMe();
  const [collapsed, setCollapsed] = useState(false);
  const [more, setMore] = useState(false);
  const [devOtp, setDevOtp] = useState<string | null>(null);

  useEffect(() => { setCollapsed(localStorage.getItem('sm_sidebar') === 'collapsed'); }, []);
  useEffect(() => { setMore(false); }, [path]);
  // Session guard: useApi already retries once after a silent refresh; a 401 that still reaches here
  // means the session is gone. Try one more refresh (another tab may have rotated it), then sign in.
  const triedRefresh = useRef(false);
  useEffect(() => { if (me) triedRefresh.current = false; }, [me]);
  useEffect(() => {
    if (!(error instanceof ApiError && error.status === 401)) return;
    if (triedRefresh.current) { router.replace(`/signin?next=${encodeURIComponent(path)}`); return; }
    triedRefresh.current = true;
    refreshSession().then((t) => (t ? reload() : router.replace(`/signin?next=${encodeURIComponent(path)}`)));
  }, [error, path, router, reload]);
  useEffect(() => { if (me?.devOtp) setDevOtp(me.devOtp); }, [me?.devOtp]);

  useRealtime();

  const toggleCollapse = () => {
    setCollapsed((c) => {
      localStorage.setItem('sm_sidebar', c ? 'open' : 'collapsed');
      return !c;
    });
  };

  const cardOn = me?.features ? me.features.card : true;
  const nav = NAV.filter((n) => (!n.admin || isStaff(me)) && (n.href !== '/app/card' || cardOn));
  const BOTTOM = cardOn ? BOTTOM_ALL : BOTTOM_NO_CARD;
  const current = nav.slice().sort((a, b) => b.href.length - a.href.length).find((n) => isActive(path, n.href));
  const title = current?.label ?? 'Okxmoney';
  const isRoot = path === '/app';
  const ident = primaryIdentity(me);

  if (error && !(error instanceof ApiError && error.status === 401) && !me) {
    return <div className="grid min-h-dvh place-items-center"><ErrorState error={error} onRetry={reload} title="Couldn't reach Okxmoney" /></div>;
  }

  return (
    <Ctx.Provider value={me ? { me, setDevOtp } : null}>
      <div className="min-h-dvh bg-[var(--bg)]">
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[90] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-[var(--ink)]">Skip to content</a>

        {/* Desktop sidebar */}
        <aside className={cx('fixed inset-y-0 left-0 z-40 hidden flex-col border-r border-[var(--line)] bg-[var(--surface-0)] transition-[width] duration-300 lg:flex', collapsed ? 'w-[76px]' : 'w-[248px]')} style={{ transitionTimingFunction: 'var(--ease)' }} aria-label="Main">
          <Link href="/app" className={cx('flex h-[72px] items-center gap-2.5', collapsed ? 'justify-center' : 'px-6')} aria-label="Okxmoney home">
            <Logo size={28} withWordmark={!collapsed} />
          </Link>
          <nav className="no-scrollbar flex-1 overflow-y-auto px-3 py-2">
            <ul className="flex flex-col gap-0.5">
              {nav.map((n) => {
                const active = n === current;
                const Icon = n.icon;
                return (
                  <li key={n.href}>
                    <Link
                      href={n.href}
                      aria-current={active ? 'page' : undefined}
                      title={collapsed ? n.label : undefined}
                      className={cx('relative flex h-10 items-center gap-3 rounded-xl text-[14.5px] font-medium transition-colors', collapsed ? 'justify-center' : 'px-3', active ? 'bg-white/[.07] text-white' : 'text-[var(--muted)] hover:bg-white/[.04] hover:text-white')}
                    >
                      {active && <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full" style={{ background: 'var(--accent-grad-diag)' }} aria-hidden />}
                      <Icon size={19} />
                      {!collapsed && <span>{n.label}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className={cx('flex items-center gap-3 border-t border-[var(--line)] p-3', collapsed && 'flex-col')}>
            {me ? (
              <Link href="/app/settings" className={cx('flex min-w-0 flex-1 items-center gap-3 rounded-xl p-1.5 hover:bg-white/[.04]', collapsed && 'justify-center')}>
                <Avatar src={me.user.avatarUrl ?? ident?.avatarUrl} name={me.user.displayName} size={34} />
                {!collapsed && (
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">@{me.user.primaryHandle}</span>
                    {ident && (
                      <span className="flex items-center gap-1 text-[12px] text-[var(--muted-2)]">
                        <PlatformIcon platform={ident.platform as Platform} size={11} /> {PLATFORM_LABEL[ident.platform as Platform] ?? ident.platform}
                      </span>
                    )}
                  </span>
                )}
              </Link>
            ) : (
              <Skeleton className="h-10 flex-1" />
            )}
            <button type="button" className="icon-btn !h-9 !w-9 shrink-0" onClick={toggleCollapse} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}>
              <IconSidebar size={17} />
            </button>
          </div>
        </aside>

        {/* Mobile header */}
        <header className="sticky top-0 z-30 border-b border-[var(--line)] bg-[rgba(0,0,0,.72)] pt-[env(safe-area-inset-top)] backdrop-blur-[14px] lg:hidden">
          <div className="flex h-14 items-center gap-2 px-3">
            {isRoot ? (
              <Link href="/app" aria-label="Okxmoney home" className="px-1"><Logo size={26} withWordmark={false} /></Link>
            ) : (
              <button type="button" className="icon-btn !h-9 !w-9 !border-transparent" aria-label="Back" onClick={() => (window.history.length > 1 ? router.back() : router.push('/app'))}><IconBack size={20} /></button>
            )}
            <h1 className="flex-1 truncate text-[17px] font-semibold">{isRoot ? `Hi, ${me?.user.displayName?.split(' ')[0] ?? ''}` : title}</h1>
            {me?.paperMode && <span className="chip !px-2 !py-0.5 !text-[10px]"><span className="status-dot" /> Beta</span>}
            <NotificationsBell />
          </div>
          {me?.paperMode && <p className="px-4 pb-1.5 text-[11px] text-[var(--muted-2)]">Beta: test money only</p>}
        </header>

        <div className={cx('transition-[padding] duration-300', collapsed ? 'lg:pl-[76px]' : 'lg:pl-[248px]')} style={{ transitionTimingFunction: 'var(--ease)' }}>
          {/* Desktop top bar */}
          <div className="sticky top-0 z-30 hidden h-16 items-center justify-end gap-3 border-b border-[var(--line)] bg-[rgba(0,0,0,.72)] px-8 backdrop-blur-[14px] lg:flex">
            {me?.paperMode && <PaperBadge />}
            <NotificationsBell />
          </div>
          {devOtp && (
            <div className="border-b border-[rgba(217,178,95,.25)] bg-[rgba(217,178,95,.08)] px-4 py-2 text-center text-[13px] text-[#f8dc94]" role="status">
              Paper mode code: <span className="mono font-medium tracking-[.2em]">{devOtp}</span>
              <button type="button" className="ml-3 underline" onClick={() => setDevOtp(null)}>Hide</button>
            </div>
          )}
          <main id="main" className="mx-auto w-full max-w-[1040px] px-4 pb-[calc(104px+env(safe-area-inset-bottom))] pt-5 sm:px-6 lg:px-8 lg:pb-16 lg:pt-8">
            {me ? children : <ShellSkeleton />}
          </main>
        </div>

        {/* Mobile bottom nav */}
        <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--line)] bg-[rgba(7,7,10,.92)] pb-[env(safe-area-inset-bottom)] backdrop-blur-[14px] lg:hidden" aria-label="Main">
          <ul className="grid grid-cols-5">
            {BOTTOM.map((href) => {
              const n = NAV.find((x) => x.href === href)!;
              const active = n === current;
              const Icon = n.icon;
              return (
                <li key={href}>
                  <Link href={href} aria-current={active ? 'page' : undefined} className={cx('flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium', active ? 'text-white' : 'text-[var(--muted-2)]')}>
                    <Icon size={22} />
                    {n.label}
                  </Link>
                </li>
              );
            })}
            <li>
              <button type="button" onClick={() => setMore(true)} aria-haspopup="dialog" className={cx('flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-medium', current && !BOTTOM.includes(current.href) ? 'text-white' : 'text-[var(--muted-2)]')}>
                <IconMore size={22} /> More
              </button>
            </li>
          </ul>
        </nav>

        <Sheet open={more} onClose={() => setMore(false)} title="More">
          <ul className="flex flex-col pb-2">
            {nav.filter((n) => !BOTTOM.includes(n.href)).map((n) => {
              const Icon = n.icon;
              return (
                <li key={n.href}>
                  <Link href={n.href} className="flex items-center gap-3 rounded-xl px-2 py-3.5 text-[16px] hover:bg-white/[.04]">
                    <span className="grid h-9 w-9 place-items-center rounded-full border border-[var(--line)] text-[var(--text-2)]"><Icon size={18} /></span>
                    <span className="flex-1">{n.label}</span>
                    <IconChevron size={16} className="text-[var(--muted-2)]" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </Sheet>
      </div>
    </Ctx.Provider>
  );
}

function ShellSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-label="Loading">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-40 w-full !rounded-[20px]" />
      <div className="grid gap-4 sm:grid-cols-2"><Skeleton className="h-48 !rounded-[20px]" /><Skeleton className="h-48 !rounded-[20px]" /></div>
    </div>
  );
}
