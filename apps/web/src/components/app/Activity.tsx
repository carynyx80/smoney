'use client';
import { useState } from 'react';
import { PLATFORM_LABEL, type Platform } from '@okxmoney/shared';
import { api } from '@/lib/api';
import { mutate } from '@/lib/hooks';
import { dateTime, origin, parseAmount, relTime, signedUsd, usd } from '@/lib/format';
import { Sheet, ConfirmSheet } from './Sheet';
import { Avatar, CopyRow, cx, KV, StatusChip, useToast } from './primitives';
import { ShareSheet } from './ShareSheet';
import { IconActivity, IconBank, IconCard, IconPlus, IconRequest, IconSend, IconToken, IconRefresh } from './icons';

export interface ActivityItem {
  id: string;
  kind: 'sent' | 'received' | 'card' | 'add_money' | 'cash_out' | 'fee' | 'refund';
  title: string;
  subtitle?: string;
  amount: string;
  status: 'pending' | 'claimed' | 'refunded' | 'completed' | 'failed';
  createdAt: string;
  counterparty?: { platform: string; handle: string; displayName?: string; avatarUrl?: string | null };
  receiptUrl?: string | null;
  paymentId?: string;
  claimUrl?: string | null;
  fee?: string;
  note?: string | null;
  cancellable?: boolean;
  [k: string]: unknown;
}

const KIND_ICON = { sent: IconSend, received: IconRequest, card: IconCard, add_money: IconPlus, cash_out: IconBank, fee: IconToken, refund: IconRefresh } as const;

export function ActivityRow({ item, onOpen }: { item: ActivityItem; onOpen?: (i: ActivityItem) => void }) {
  const Icon = KIND_ICON[item.kind] ?? IconActivity;
  const positive = parseAmount(item.amount) > 0n;
  return (
    <button type="button" onClick={() => onOpen?.(item)} className="group flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left transition-colors hover:bg-white/[.04] focus-visible:bg-white/[.04] sm:px-3">
      {item.counterparty ? (
        <Avatar src={item.counterparty.avatarUrl} name={item.counterparty.displayName ?? item.counterparty.handle} platform={item.counterparty.platform} size={40} />
      ) : (
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface-2)] text-[var(--text-2)]"><Icon size={18} /></span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-medium">{item.title}</span>
        <span className="flex items-center gap-2 truncate text-[13px] text-[var(--muted-2)]">
          {item.subtitle && <span className="truncate">{item.subtitle}</span>}
          {item.subtitle && <span aria-hidden>·</span>}
          <span className="shrink-0">{relTime(item.createdAt)}</span>
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span className={cx('mono text-[15px] tabular-nums', positive ? 'text-[var(--success)]' : 'text-white')}>{signedUsd(item.amount)}</span>
        {item.status !== 'completed' && <StatusChip status={item.status} />}
      </span>
    </button>
  );
}

export function ActivityDrawer({ item, onClose }: { item: ActivityItem | null; onClose: () => void }) {
  const toast = useToast();
  const [share, setShare] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const receipt = item ? item.receiptUrl ? (item.receiptUrl.startsWith('http') ? item.receiptUrl : origin() + item.receiptUrl) : `${origin()}/app/activity?id=${encodeURIComponent(item.id)}` : '';
  const canCancel = item && item.kind === 'sent' && item.status === 'pending' && item.cancellable !== false;

  const cancel = async () => {
    if (!item) return;
    setBusy(true);
    setErr(null);
    try {
      await api(`/v1/payments/${encodeURIComponent(item.paymentId ?? item.id)}/cancel`, { method: 'POST', body: {}, idempotent: true });
      toast('Cancelled. The money is back in your balance.', 'success');
      mutate('/v1/activity');
      mutate('/v1/me');
      setConfirmCancel(false);
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not cancel');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Sheet open={!!item} onClose={onClose} title="Receipt" variant="drawer">
        {item && (
          <div className="flex flex-col gap-5 pb-4">
            <div className="flex flex-col items-center gap-3 pt-2 text-center">
              {item.counterparty && <Avatar src={item.counterparty.avatarUrl} name={item.counterparty.displayName ?? item.counterparty.handle} platform={item.counterparty.platform} size={64} />}
              <p className="text-[15px] text-[var(--muted)]">{item.title}</p>
              <p className="mono display text-[40px] font-medium tabular-nums">{signedUsd(item.amount)}</p>
              <StatusChip status={item.status} />
            </div>
            <div className="card divide-y divide-[var(--line)] !rounded-2xl px-4 py-2">
              {item.counterparty && <KV k={PLATFORM_LABEL[item.counterparty.platform as Platform] ?? item.counterparty.platform} v={`@${item.counterparty.handle}`} />}
              {item.subtitle && <KV k="Details" v={<span className="font-sans">{item.subtitle}</span>} />}
              {item.note && <KV k="Note" v={<span className="font-sans">{item.note}</span>} />}
              {item.fee && parseAmount(item.fee) > 0n && <KV k="Fee" v={usd(item.fee)} />}
              <KV k="Date" v={dateTime(item.createdAt)} />
              <KV k="Reference" v={<span className="text-xs">{item.id}</span>} />
            </div>
            {item.claimUrl && item.status === 'pending' && <CopyRow label="Claim link" value={item.claimUrl} />}
            {item.status === 'pending' && item.kind === 'sent' && (
              <p className="text-[13px] text-[var(--muted)]">They&apos;ll get a link to claim it. If they don&apos;t claim in 30 days, you get it back.</p>
            )}
            <div className="flex flex-col gap-2">
              <button type="button" className="btn btn-primary w-full" onClick={() => setShare(receipt)}>Share receipt</button>
              {item.claimUrl && item.status === 'pending' && <button type="button" className="btn btn-ghost w-full" onClick={() => setShare(item.claimUrl!)}>Share claim link</button>}
              {canCancel && <button type="button" className="btn btn-ghost w-full text-[var(--error)]" onClick={() => setConfirmCancel(true)}>Cancel and refund</button>}
            </div>
          </div>
        )}
      </Sheet>
      <ShareSheet open={!!share} onClose={() => setShare(null)} url={share ?? ''} title={share === receipt ? 'Share receipt' : 'Share claim link'} />
      <ConfirmSheet open={confirmCancel} onClose={() => setConfirmCancel(false)} title="Cancel this payment?" body={`The full ${item ? usd(parseAmount(item.amount) < 0n ? -parseAmount(item.amount) : parseAmount(item.amount)) : ''} (and the fee) goes back to your balance. The claim link stops working.`} confirmLabel="Cancel payment" danger onConfirm={cancel} busy={busy} error={err} />
    </>
  );
}
