'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { Sheet } from './Sheet';
import { Qr } from './Qr';
import { CopyRow } from './primitives';
import { IconShare } from './icons';

/** Copy / native share / QR for any link (claim links, request links, receipts, pay links). */
export function ShareSheet({ open, onClose, url, title = 'Share link', text, intro }: { open: boolean; onClose: () => void; url: string; title?: string; text?: string; intro?: ReactNode }) {
  const [canShare, setCanShare] = useState(false);
  useEffect(() => setCanShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function'), []);
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="flex flex-col gap-4 pb-2">
        {intro && <div className="text-sm text-[var(--muted)]">{intro}</div>}
        <CopyRow value={url} />
        {canShare && (
          <button type="button" className="btn btn-primary w-full" onClick={() => navigator.share({ title: 'Okxmoney', text, url }).catch(() => {})}>
            <IconShare size={18} /> Share
          </button>
        )}
        <div className="flex justify-center pt-2"><Qr value={url} label="Scan to open" /></div>
      </div>
    </Sheet>
  );
}

export function ShareButton({ url, text, className, children }: { url: string; text?: string; className?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className ?? 'btn btn-ghost !gap-2'} onClick={() => setOpen(true)}>
        <IconShare size={16} /> {children ?? 'Share'}
      </button>
      <ShareSheet open={open} onClose={() => setOpen(false)} url={url} text={text} />
    </>
  );
}
