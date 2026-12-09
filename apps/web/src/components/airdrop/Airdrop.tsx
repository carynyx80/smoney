'use client';
import Link from 'next/link';
import { AIRDROP } from '@smoney/shared';
import { useApi, mutate } from '@/lib/hooks';
import { Card, cx, SectionTitle, SkeletonRows } from '@/components/app/primitives';
import { LinkedWallets } from '@/components/app/LinkedWallets';

interface Info {
  poolUsd: number; winners: number; perWinnerUsd: number; source: string; maxPoints: number; endsAt: string | null; beta: boolean;
  fund: { address: string; network: string; networkName: string; fundedUsd: string | null; explorerUrl: string | null } | null;
}
interface Board { items: { rank: number; handle: string; avatarUrl: string | null; points: number; eligible: boolean; you: boolean }[]; you: { rank: number; points: number } | null; participants: number }
interface Tasks { points: number; maxPoints: number; eligible: boolean; tasks: { id: string; title: string; detail: string; points: number; href: string; required?: boolean; done: boolean }[] }

const money = (n: number) => `$${n.toLocaleString('en-US')}`;

function Pool({ info }: { info: Info }) {
  const funded = info.fund?.fundedUsd != null ? Math.min(Number(info.fund.fundedUsd), info.poolUsd) : null;
  return (
    <Card className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mono-label">Prize pool</p>
          <p className="display mt-1 text-[52px] leading-none sm:text-[64px]">{money(info.poolUsd)}</p>
          <p className="mt-2 text-[15px] text-[var(--muted)]">{info.winners} winners · {money(info.perWinnerUsd)} each, paid in USDC</p>
        </div>
        <div className="text-right text-[14px] text-[var(--muted)]">
          <p>Ends</p>
          <p className="text-[var(--text)]">{info.endsAt ? new Date(info.endsAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : 'Date announced soon'}</p>
        </div>
      </div>
      <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-4">
        <p className="text-[14px] font-medium">Where the money comes from</p>
        <p className="mt-1 text-[14px] text-[var(--muted)]">
          The whole pool is paid from {info.source}. Every trade of the $SMONEY token pays a small creator fee to the Smoney team, and those fees go into this pool. No beta user pays anything, and the test money in the beta is never converted.
        </p>
        {info.fund ? (
          <div className="mt-3">
            <div className="flex justify-between text-[13px]"><span className="text-[var(--muted)]">Funded so far</span><span className="mono">{funded != null ? `${money(Math.floor(funded))} of ${money(info.poolUsd)}` : 'Checking…'}</span></div>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--surface-4)]"><div className="h-full rounded-full bg-[var(--accent-a)]" style={{ width: `${funded != null ? (funded / info.poolUsd) * 100 : 0}%` }} /></div>
            <p className="mt-2 break-all text-[12px] text-[var(--muted-2)]">
              Pool wallet on {info.fund.networkName}: {info.fund.explorerUrl ? <a className="mono underline" href={info.fund.explorerUrl} target="_blank" rel="noopener noreferrer">{info.fund.address}</a> : <span className="mono">{info.fund.address}</span>}. Anyone can check its balance.
            </p>
          </div>
        ) : (
          <p className="mt-3 text-[13px] text-[var(--muted-2)]">The public pool wallet is published here when the token launches, so anyone can watch the fees arrive.</p>
        )}
      </div>
    </Card>
  );
}

function Rules({ info }: { info: Info }) {
  const rules = [
    `Do the tasks in the beta to earn points (up to ${info.maxPoints}).`,
    `When the beta ends, the top ${info.winners} on the leaderboard each win ${money(info.perWinnerUsd)} in USDC.`,
    'Ties go to whoever reached that score first.',
    'You must link the wallet that should receive your prize. No linked wallet, no prize.',
    'One account per person. Duplicate accounts, or sending test money between your own accounts to farm points, are disqualified.',
    'Before payout, winners may be asked to verify a social account. Prizes are sent from the public pool wallet so anyone can check them.',
    'Free to enter. Test money has no value and cannot be cashed out.',
  ];
  return (
    <Card className="flex flex-col gap-3">
      <SectionTitle>How it works</SectionTitle>
      <ol className="flex flex-col gap-2.5">
        {rules.map((r, i) => (
          <li key={i} className="flex gap-3 text-[14px]"><span className="mono w-5 shrink-0 text-[var(--accent-a)]">{i + 1}.</span><span className="text-[var(--text-2)]">{r}</span></li>
        ))}
      </ol>
    </Card>
  );
}

function Leaderboard({ board, loading }: { board?: Board; loading: boolean }) {
  return (
    <Card pad={false} className="p-4 sm:p-5">
      <SectionTitle action={board ? <span className="text-[13px] text-[var(--muted)]">{board.participants.toLocaleString()} taking part</span> : undefined}>Leaderboard</SectionTitle>
      {loading && <SkeletonRows n={4} />}
      {board && board.items.length === 0 && <p className="py-4 text-[14px] text-[var(--muted)]">No one has points yet. Be first.</p>}
      {board && board.items.length > 0 && (
        <ol>
          {board.items.map((r) => (
            <li key={r.rank} className={cx('flex items-center gap-3 border-b border-[var(--line)] py-2.5 last:border-0', r.you && 'text-[var(--accent-a)]')}>
              <span className="mono w-8 shrink-0 text-[13px] text-[var(--muted-2)]">{r.rank}</span>
              <span className="min-w-0 flex-1 truncate text-[15px]">@{r.handle}{r.you ? ' (you)' : ''}</span>
              {!r.eligible && <span className="hidden text-[12px] text-[var(--muted-2)] sm:inline">no wallet yet</span>}
              <span className="mono text-[15px]">{r.points}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

/** Public page: pool, funding, rules, leaderboard. */
export function AirdropPublic() {
  const info = useApi<Info>('/v1/airdrop');
  const board = useApi<Board>('/v1/airdrop/leaderboard');
  if (!info.data) return <Card><SkeletonRows n={3} /></Card>;
  return (
    <div className="flex flex-col gap-4">
      <Pool info={info.data} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Rules info={info.data} />
        <Leaderboard board={board.data} loading={board.loading} />
      </div>
    </div>
  );
}

/** In-app tab: your points and tasks, plus everything on the public page. */
export function AirdropApp() {
  const info = useApi<Info>('/v1/airdrop');
  const tasks = useApi<Tasks>('/v1/beta/tasks');
  const board = useApi<Board>('/v1/beta/leaderboard');
  const t = tasks.data;
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="mono-label">Your points</p>
          <p className="display mt-1 text-[48px] leading-none">{t ? t.points : '–'}<span className="text-[22px] text-[var(--muted-2)]"> / {t?.maxPoints ?? '–'}</span></p>
        </div>
        <div className="text-right">
          <p className="mono-label">Your rank</p>
          <p className="display mt-1 text-[40px] leading-none">{board.data?.you ? `#${board.data.you.rank}` : '–'}</p>
          <p className={cx('mt-1 text-[13px]', t?.eligible ? 'text-[var(--success)]' : 'text-[var(--warning)]')}>{t ? (t.eligible ? 'Eligible to win' : 'Link a wallet to be eligible') : ''}</p>
        </div>
      </Card>

      <Card pad={false} className="p-4 sm:p-5">
        <SectionTitle action={<button type="button" className="text-[13px] text-[var(--muted)] hover:text-[var(--text)]" onClick={() => { mutate('/v1/beta/tasks'); mutate('/v1/beta/leaderboard'); }}>Refresh</button>}>Tasks</SectionTitle>
        {!t && <SkeletonRows n={5} />}
        {t && (
          <ul>
            {t.tasks.map((k) => (
              <li key={k.id} className="flex items-center gap-3 border-b border-[var(--line)] py-3 last:border-0">
                <span aria-hidden className={cx('grid h-6 w-6 shrink-0 place-items-center rounded-full border text-[12px]', k.done ? 'border-[var(--success)] bg-[var(--success)] text-[var(--ink)]' : 'border-[var(--line-strong)]')}>{k.done ? '✓' : ''}</span>
                <div className="min-w-0 flex-1">
                  <p className={cx('text-[15px]', k.done && 'text-[var(--muted)]')}>{k.title}{k.required && !k.done ? <span className="ml-2 text-[12px] text-[var(--warning)]">required</span> : null}</p>
                  <p className="text-[13px] text-[var(--muted-2)]">{k.detail}</p>
                </div>
                <span className="mono shrink-0 text-[14px] text-[var(--muted)]">+{k.points}</span>
                {!k.done && k.id !== 'link_wallet' && <Link href={k.href} className="btn btn-ghost !h-9 shrink-0 !px-3 text-[13px]">Go</Link>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      {t && !t.eligible && <LinkedWallets purpose="airdrop" />}

      {info.data && <Pool info={info.data} />}
      <div className="grid gap-4 lg:grid-cols-2">
        {info.data && <Rules info={info.data} />}
        <Leaderboard board={board.data} loading={board.loading} />
      </div>
      <p className="text-center text-[12px] text-[var(--muted-2)]">Prize pool {money(AIRDROP.poolUsd)} · {AIRDROP.winners} winners · funded by {AIRDROP.source}</p>
    </div>
  );
}
