'use client';
import Link from 'next/link';
import { useState } from 'react';
import { AIRDROP, POST_PLATFORM_LABEL, type PostPlatform } from '@okxmoney/shared';
import { useApi, mutate } from '@/lib/hooks';
import { api } from '@/lib/api';
import { relTime } from '@/lib/format';
import { Card, cx, InlineError, SectionTitle, SkeletonRows, StatusChip, useToast } from '@/components/app/primitives';
import { LinkedWallets } from '@/components/app/LinkedWallets';

interface Info {
  poolUsd: number; winners: number; perWinnerUsd: number; source: string; maxPoints: number; endsAt: string | null; beta: boolean;
  fund: { address: string; network: string; networkName: string; fundedUsd: string | null; explorerUrl: string | null } | null;
}
interface Board { items: { rank: number; handle: string; avatarUrl: string | null; points: number; eligible: boolean; you: boolean }[]; you: { rank: number; points: number } | null; participants: number }
interface Tasks { points: number; bonusPoints: number; maxPoints: number; eligible: boolean; missing: string[]; tasks: { id: string; title: string; detail: string; points: number; href: string; required?: boolean; done: boolean }[] }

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
          The whole pool is paid from the Okxmoney treasury. 90% of every fee Okxmoney earns goes to the treasury, which pays for airdrops like this one, marketing and running Okxmoney. The other 10% buys back and burns $Okxmoney once it launches. No beta user pays anything, and the test money in the beta is never converted.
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
          <p className="mt-3 text-[13px] text-[var(--muted-2)]">The public pool wallet has not been published yet. Once it is, you will find it here and can watch the fees arrive.</p>
        )}
      </div>
    </Card>
  );
}

function Rules({ info }: { info: Info }) {
  const rules = [
    `Do the tasks in the beta to earn points (${info.maxPoints} for all of them).`,
    'Post about Okxmoney anywhere public and submit the link. Your first post finishes the post task; every post the team approves adds 10 bonus points. Submit as many as you like.',
    `When the beta ends, the top ${info.winners} on the leaderboard each win ${money(info.perWinnerUsd)} in USDC.`,
    'Ties go to whoever reached that score first.',
    'To win you need two things: a linked prize wallet and at least one submitted post.',
    'One account per person. Duplicate accounts, farming points between your own accounts, or submitting posts that aren\'t yours or aren\'t about Okxmoney are disqualified.',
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
              {!r.eligible && <span className="hidden text-[12px] text-[var(--muted-2)] sm:inline">not eligible yet</span>}
              <span className="mono text-[15px]">{r.points}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

const missingText = (m: string[]) =>
  m.includes('link_wallet') && m.includes('post') ? 'Link a wallet and submit a post to be eligible'
  : m.includes('link_wallet') ? 'Link a wallet to be eligible'
  : 'Submit a post to be eligible';

interface Submission { id: string; url: string; platform: PostPlatform; status: 'PENDING' | 'APPROVED' | 'REJECTED'; note: string | null; createdAt: string; bonus: number }

const SHARE_TEXT = 'I\'m testing @okxmoneyink, the first social money. Your @ is your account number: pay anyone on X, Instagram or TikTok. Beta is live: okxmoney.ink';

/** Post about Okxmoney, paste the link, repeat. First post finishes the task; each approved post adds a bonus. */
function Submissions() {
  const q = useApi<{ items: Submission[]; bonusPerPost: number; perDay: number }>('/v1/beta/submissions');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const items = q.data?.items ?? [];
  const approved = items.filter((i) => i.status === 'APPROVED').length;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) { setErr('Paste the link to your post first.'); return; }
    setBusy(true);
    setErr(null);
    try {
      await api('/v1/beta/submissions', { method: 'POST', body: { url: url.trim() } });
      setUrl('');
      toast(items.length === 0 ? 'Post submitted. Post task done.' : 'Post submitted for review.', 'success');
      mutate('/v1/beta/submissions');
      mutate('/v1/beta/tasks');
      mutate('/v1/beta/leaderboard');
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : 'Could not submit that link.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card className="flex flex-col gap-4" >
      <div id="submit" className="-mt-24 pt-24" aria-hidden />
      <SectionTitle action={items.length ? <span className="text-[13px] text-[var(--muted)]">{items.length} submitted · {approved} approved</span> : undefined}>Post about Okxmoney</SectionTitle>
      <p className="-mt-2 text-[14px] text-[var(--muted)]">
        Share a public post about Okxmoney on X, Instagram, TikTok or anywhere else, then paste its link here. Your first post finishes the post task. Every post the team approves adds <span className="text-[var(--text)]">+{q.data?.bonusPerPost ?? 10} points</span>, and there is no limit, so keep posting.
      </p>
      <div className="flex flex-wrap gap-2">
        <a className="btn btn-ghost !h-10 !px-4 text-[14px]" href={`https://x.com/intent/post?text=${encodeURIComponent(SHARE_TEXT)}`} target="_blank" rel="noopener noreferrer">Write a post on X</a>
        <button type="button" className="btn btn-ghost !h-10 !px-4 text-[14px]" onClick={() => { navigator.clipboard?.writeText(SHARE_TEXT).then(() => toast('Post text copied', 'success')).catch(() => undefined); }}>Copy post text</button>
      </div>
      <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row" noValidate>
        <label htmlFor="post-url" className="sr-only">Link to your post</label>
        <input
          id="post-url"
          className="input mono flex-1"
          inputMode="url"
          autoComplete="off"
          placeholder="https://x.com/you/status/…"
          value={url}
          onChange={(e) => { setUrl(e.target.value); if (err) setErr(null); }}
          aria-invalid={!!err}
          aria-describedby={err ? 'post-url-err' : undefined}
        />
        <button type="submit" className="btn btn-primary shrink-0" disabled={busy}>{busy ? 'Submitting…' : 'Submit post'}</button>
      </form>
      <div id="post-url-err"><InlineError>{err}</InlineError></div>
      <p className="-mt-2 text-[12px] text-[var(--muted-2)]">Up to {q.data?.perDay ?? 10} posts a day. Each post can be submitted once. Posts that aren&apos;t yours, aren&apos;t public or aren&apos;t about Okxmoney are rejected.</p>

      {q.loading && <SkeletonRows n={2} />}
      {items.length > 0 && (
        <ul className="flex flex-col">
          {items.map((s) => (
            <li key={s.id} className="flex items-center gap-3 border-t border-[var(--line)] py-3">
              <span className="w-[72px] shrink-0 text-[13px] text-[var(--muted)]">{POST_PLATFORM_LABEL[s.platform] ?? s.platform}</span>
              <a href={s.url} target="_blank" rel="noopener noreferrer" className="mono min-w-0 flex-1 truncate text-[13px] text-[var(--text-2)] hover:text-[var(--text)]">{s.url.replace(/^https:\/\//, '')}</a>
              <span className="hidden shrink-0 text-[12px] text-[var(--muted-2)] sm:inline">{relTime(s.createdAt)}</span>
              {s.bonus > 0 && <span className="mono shrink-0 text-[13px] text-[var(--success)]">+{s.bonus}</span>}
              <span title={s.status === 'REJECTED' && s.note ? s.note : undefined}><StatusChip status={s.status} label={s.status === 'PENDING' ? 'In review' : s.status === 'APPROVED' ? 'Approved' : 'Rejected'} /></span>
            </li>
          ))}
        </ul>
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
          {t && t.bonusPoints > 0 && <p className="mt-1 text-[13px] text-[var(--success)]">includes +{t.bonusPoints} from approved posts</p>}
        </div>
        <div className="text-right">
          <p className="mono-label">Your rank</p>
          <p className="display mt-1 text-[40px] leading-none">{board.data?.you ? `#${board.data.you.rank}` : '–'}</p>
          <p className={cx('mt-1 text-[13px]', t?.eligible ? 'text-[var(--success)]' : 'text-[var(--warning)]')}>{t ? (t.eligible ? 'Eligible to win' : missingText(t.missing)) : ''}</p>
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
                {!k.done && k.id === 'post' && <a href="#submit" className="btn btn-ghost !h-9 shrink-0 !px-3 text-[13px]">Go</a>}
                {!k.done && k.id !== 'link_wallet' && k.id !== 'post' && <Link href={k.href} className="btn btn-ghost !h-9 shrink-0 !px-3 text-[13px]">Go</Link>}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Submissions />

      {t && t.missing.includes('link_wallet') && <LinkedWallets purpose="airdrop" />}

      {info.data && <Pool info={info.data} />}
      <div className="grid gap-4 lg:grid-cols-2">
        {info.data && <Rules info={info.data} />}
        <Leaderboard board={board.data} loading={board.loading} />
      </div>
      <p className="text-center text-[12px] text-[var(--muted-2)]">Prize pool {money(AIRDROP.poolUsd)} · {AIRDROP.winners} winners · paid from {AIRDROP.source}</p>
    </div>
  );
}
