'use client';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { LOOKUP, PLATFORM_LABEL, parseLookupQuery, type LookupResponse, type Platform, type ProfileMatch } from '@okxmoney/shared';
import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { api } from '@/lib/api';
import { useDebounced } from '@/lib/hooks';
import { compact } from '@/lib/format';
import { Avatar, cx, Skeleton, Verified } from './primitives';
import { IconChevron, IconLink, IconPhone, IconRefresh, IconSearch, IconClose } from './icons';

export type SelectedRecipient =
  | { kind: 'profile'; match: ProfileMatch }
  | { kind: 'phone'; phone: string };

export function recipientBody(r: SelectedRecipient) {
  if (r.kind === 'phone') return { platform: 'whatsapp' as const, handle: r.phone };
  return { platform: r.match.platform, handle: r.match.handle, ...(r.match.platformUserId ? { platformUserId: r.match.platformUserId } : {}) };
}
export function recipientKey(r: SelectedRecipient) {
  return r.kind === 'phone' ? `whatsapp:${r.phone}` : `${r.match.platform}:${r.match.platformUserId ?? r.match.handle}`;
}
export function recipientLabel(r: SelectedRecipient) {
  return r.kind === 'phone' ? r.phone : `@${r.match.handle}`;
}

const HINTS: Record<string, string> = {
  bad_handle: "That doesn't look like a username. Try letters, numbers, dots or underscores.",
  bad_url: "We couldn't read that link.",
  unsupported_site: "We can't send to profiles on that site yet. Try X, TikTok, Instagram, Facebook, Telegram, YouTube, GitHub or a WhatsApp number.",
  no_handle: "That link doesn't point to a profile.",
  bad_phone: 'Phone numbers need a country code, like +234 801 234 5678.',
  bad_okxmoney_link: 'Okxmoney links look like okxmoney.ink/@name.',
};

interface Props {
  onSelect: (r: SelectedRecipient) => void;
  initialQuery?: string;
  placeholder?: string;
  compact?: boolean;
  autoFocus?: boolean;
  /** Label for the confirm button on single matches */
  confirmLabel?: (r: SelectedRecipient) => string;
}

export function RecipientLookup({ onSelect, initialQuery = '', placeholder = 'Username, profile link or phone', compact: isCompact, autoFocus, confirmLabel }: Props) {
  const [q, setQ] = useState(initialQuery);
  const [phoneMode, setPhoneMode] = useState(false);
  const [res, setRes] = useState<LookupResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [linkHint, setLinkHint] = useState(false);
  const seq = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const reduce = useReducedMotion();
  const dq = useDebounced(q, LOOKUP.debounceMs);

  const parsed = dq.trim() ? parseLookupQuery(phoneMode && !dq.trim().startsWith('+') ? `+${dq.trim()}` : dq) : null;
  const phone = parsed?.kind === 'phone' ? parsed.phone : null;
  const invalid = parsed?.kind === 'invalid' ? parsed.reason : null;

  useEffect(() => {
    if (!parsed || parsed.kind === 'invalid' || parsed.kind === 'phone') {
      seq.current++;
      setRes(null);
      setLoading(false);
      setError(null);
      return;
    }
    const my = ++seq.current;
    setLoading(true);
    setError(null);
    api<LookupResponse>('/v1/lookup', { method: 'POST', body: { query: dq.trim() } })
      .then((r) => { if (my === seq.current) setRes(r); })
      .catch((e) => { if (my === seq.current) { setRes(null); setError(e instanceof Error ? e.message : 'Lookup failed'); } })
      .finally(() => { if (my === seq.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dq, nonce, phoneMode]);

  const typing = q !== dq;
  const matches = res?.matches ?? [];
  const failed = res?.failedProviders ?? [];
  const showNoMatch = !!res && !loading && !typing && matches.length === 0 && !phone;

  const reset = (mode: 'name' | 'link' | 'phone') => {
    setQ('');
    setRes(null);
    setPhoneMode(mode === 'phone');
    setLinkHint(mode === 'link');
    setTimeout(() => inputRef.current?.focus(), 0);
  };

  const motionProps = reduce ? {} : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0 }, transition: { duration: 0.22, ease: [0.2, 0.8, 0.2, 1] as const } };

  return (
    <div className="flex flex-col gap-4">
      <div className="relative">
        <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[var(--muted-2)]">{phoneMode ? <IconPhone size={18} /> : <IconSearch size={18} />}</span>
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          autoFocus={autoFocus}
          type={phoneMode ? 'tel' : 'text'}
          inputMode={phoneMode ? 'tel' : 'text'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-label={phoneMode ? 'WhatsApp phone number' : 'Who are you paying?'}
          placeholder={phoneMode ? '+234 801 234 5678' : linkHint ? 'Paste a link like tiktok.com/@name' : placeholder}
          className={cx('input !pl-11 !pr-11', isCompact ? '!h-12' : '!h-14 !rounded-2xl !text-[17px]')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matches.length === 1 && !typing) onSelect({ kind: 'profile', match: matches[0]! });
            else if (e.key === 'Enter' && phone) onSelect({ kind: 'phone', phone });
          }}
        />
        {q && (
          <button type="button" aria-label="Clear" onClick={() => reset(phoneMode ? 'phone' : 'name')} className="absolute right-3 top-1/2 grid h-8 w-8 -translate-y-1/2 place-items-center rounded-full text-[var(--muted)] hover:bg-white/10 hover:text-white">
            <IconClose size={16} />
          </button>
        )}
      </div>

      {phoneMode && (
        <button type="button" className="self-start text-[13px] text-[var(--muted)] hover:text-white" onClick={() => reset('name')}>Search a username instead</button>
      )}

      <div aria-live="polite" className="flex flex-col gap-3">
        {invalid && invalid !== 'empty' && !typing && <p className="text-sm text-[var(--muted)]">{HINTS[invalid] ?? "We couldn't read that."}</p>}

        {phone && !typing && (
          <motion.div {...motionProps} className="card flex items-center gap-4 p-4">
            <span className="grid h-12 w-12 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface-2)]"><PlatformIcon platform="whatsapp" size={22} /></span>
            <div className="min-w-0 flex-1">
              <p className="mono text-[17px]">{phone}</p>
              <p className="text-[13px] text-[var(--muted)]">WhatsApp number. They&apos;ll confirm it with a code to claim.</p>
            </div>
            <button type="button" className="btn btn-primary !h-10" onClick={() => onSelect({ kind: 'phone', phone })}>{confirmLabel?.({ kind: 'phone', phone }) ?? 'Continue'}</button>
          </motion.div>
        )}

        {(loading || typing) && parsed && parsed.kind !== 'invalid' && parsed.kind !== 'phone' && (
          <div className="flex flex-col gap-2" role="status" aria-label="Searching">
            <p className="shimmer-text text-sm">Checking X, TikTok, Instagram and more…</p>
            {[0, 1, 2].map((i) => (
              <div key={i} className="card flex items-center gap-3 p-4">
                <Skeleton className="h-12 w-12 !rounded-full" />
                <div className="flex-1 space-y-2"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-1/4" /></div>
              </div>
            ))}
          </div>
        )}

        {error && !loading && !typing && (
          <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--line)] px-4 py-3 text-sm">
            <span className="text-[var(--error)]">{error}</span>
            <button type="button" className="btn btn-ghost !h-9 !gap-2 !px-3" onClick={() => setNonce((n) => n + 1)}><IconRefresh size={14} /> Retry</button>
          </div>
        )}

        {!loading && !typing && matches.length === 1 && (
          <AnimatePresence mode="popLayout">
            <motion.div key={matches[0]!.id} {...motionProps}>
              <SingleMatch m={matches[0]!} onConfirm={() => onSelect({ kind: 'profile', match: matches[0]! })} label={confirmLabel?.({ kind: 'profile', match: matches[0]! })} />
            </motion.div>
          </AnimatePresence>
        )}

        {!loading && !typing && matches.length > 1 && (
          <>
            <ul className="flex flex-col gap-2" aria-label="Matching profiles">
              {matches.map((m, i) => (
                <motion.li key={m.id} {...motionProps} transition={reduce ? undefined : { duration: 0.22, delay: i * 0.05, ease: [0.2, 0.8, 0.2, 1] }}>
                  <MatchCard m={m} onClick={() => onSelect({ kind: 'profile', match: m })} />
                </motion.li>
              ))}
            </ul>
            <p className="text-[13px] text-[var(--muted)]">{matches.some((m) => m.unconfirmed) ? 'Pick the app they use. "Not checked" means we can\'t look that app up, so open the profile to make sure it\'s them.' : 'Same name, different people. Check the photo and followers before you send.'}</p>
          </>
        )}

        {!loading && !typing && failed.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {failed.map((p) => (
              <button key={p} type="button" onClick={() => setNonce((n) => n + 1)} className="inline-flex items-center gap-2 rounded-full border border-[var(--line-strong)] bg-[var(--surface-2)] px-3 py-1.5 text-[12px] text-[var(--muted)] hover:text-white">
                Couldn&apos;t check {PLATFORM_LABEL[p as Platform] ?? p} <IconRefresh size={12} /> <span className="sr-only">Retry</span>
              </button>
            ))}
          </div>
        )}

        {showNoMatch && (
          <div className="card p-5">
            <p className="font-semibold">No one found for &ldquo;{dq.trim()}&rdquo;</p>
            <p className="mt-1 text-sm text-[var(--muted)]">Try one of these:</p>
            <div className="mt-3 flex flex-col gap-2">
              <NoMatchOption icon={<IconSearch size={18} />} label="Search a different name" onClick={() => reset('name')} />
              <NoMatchOption icon={<IconLink size={18} />} label="Paste a profile link" onClick={() => reset('link')} />
              <NoMatchOption icon={<IconPhone size={18} />} label="Send to a phone number (WhatsApp)" onClick={() => reset('phone')} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function NoMatchOption({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex items-center gap-3 rounded-xl border border-[var(--line)] px-4 py-3 text-left text-[15px] transition-colors hover:border-[var(--line-hover)] hover:bg-white/[.04]">
      <span className="text-[var(--muted)]">{icon}</span>
      <span className="flex-1">{label}</span>
      <IconChevron size={16} className="text-[var(--muted-2)]" />
    </button>
  );
}

function OpenProfile({ m }: { m: ProfileMatch }) {
  if (!m.profileUrl) return null;
  return (
    <a href={m.profileUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="text-[13px] text-[var(--accent-a)] underline-offset-2 hover:underline">
      Open profile ↗
    </a>
  );
}

export function MatchMeta({ m }: { m: ProfileMatch }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-[var(--muted)]">
      {!m.unconfirmed && <><span className="mono">@{m.handle}</span><span aria-hidden>·</span></>}
      <span>{PLATFORM_LABEL[m.platform as Platform]}</span>
      {m.unconfirmed && <><span aria-hidden>·</span><span>not checked</span></>}
      {m.followerCount !== null && m.followerCount !== undefined && (<><span aria-hidden>·</span><span><span className="mono">{compact(m.followerCount)}</span> followers</span></>)}
    </span>
  );
}

export function MatchCard({ m, onClick }: { m: ProfileMatch; onClick: () => void }) {
  const label = `${m.displayName}, @${m.handle} on ${PLATFORM_LABEL[m.platform as Platform]}${m.onOkxmoney ? ', on Okxmoney' : ''}${m.unconfirmed ? ', not checked' : ''}`;
  return (
    <div role="button" tabIndex={0} onClick={onClick} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
      className="card card-hover flex w-full cursor-pointer items-center gap-3 p-3.5 text-left sm:p-4" aria-label={label}>
      {m.unconfirmed
        ? <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface-2)]"><PlatformIcon platform={m.platform} size={22} /></span>
        : <Avatar src={m.avatarUrl} name={m.displayName} platform={m.platform} size={48} />}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[15px] font-semibold">{m.displayName}</span>
          {m.onOkxmoney && <Verified />}
        </span>
        <MatchMeta m={m} />
      </span>
      {m.unconfirmed && <OpenProfile m={m} />}
      <IconChevron size={18} className="shrink-0 text-[var(--muted-2)]" />
    </div>
  );
}

function SingleMatch({ m, onConfirm, label }: { m: ProfileMatch; onConfirm: () => void; label?: string }) {
  return (
    <div className="card flex flex-col items-center gap-3 p-6 text-center">
      {m.unconfirmed
        ? <span className="grid h-[72px] w-[72px] place-items-center rounded-full border border-[var(--line)] bg-[var(--surface-2)]"><PlatformIcon platform={m.platform} size={30} /></span>
        : <Avatar src={m.avatarUrl} name={m.displayName} platform={m.platform} size={72} />}
      <div>
        <p className="flex items-center justify-center gap-2 text-lg font-semibold">{m.displayName} {m.onOkxmoney && <Verified label={false} />}</p>
        <div className="mt-1 flex justify-center"><MatchMeta m={m} /></div>
        {m.onOkxmoney ? <p className="mt-2 text-[13px] text-[var(--success)]">On Okxmoney. Arrives instantly.</p>
          : m.unconfirmed ? <p className="mt-2 max-w-sm text-[13px] text-[var(--muted)]">We can&apos;t look up {PLATFORM_LABEL[m.platform as Platform]} profiles, so check the spelling. The money waits safely until @{m.handle} signs in with {PLATFORM_LABEL[m.platform as Platform]}, and comes back to you if no one claims it.</p>
          : <p className="mt-2 text-[13px] text-[var(--muted)]">Not on Okxmoney yet. They&apos;ll get a claim link.</p>}
        {m.unconfirmed && <div className="mt-2"><OpenProfile m={m} /></div>}
      </div>
      <button type="button" className="btn btn-primary mt-1 w-full sm:w-auto" onClick={onConfirm}>{label ?? `Pay @${m.handle}`}<span className="arrow" aria-hidden>→</span></button>
    </div>
  );
}
