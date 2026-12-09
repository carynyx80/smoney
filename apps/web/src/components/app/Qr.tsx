'use client';
import { QRCodeSVG } from 'qrcode.react';

/** White-tile QR code (dark modules on white for reliable scanning). */
export function Qr({ value, size = 168, label }: { value: string; size?: number; label?: string }) {
  return (
    <figure className="inline-flex flex-col items-center gap-2">
      <div className="rounded-2xl bg-white p-3" role="img" aria-label={label ?? `QR code for ${value}`}>
        <QRCodeSVG value={value} size={size} level="M" bgColor="#ffffff" fgColor="#0a0a0c" />
      </div>
      {label && <figcaption className="text-xs text-[var(--muted-2)]">{label}</figcaption>}
    </figure>
  );
}
