'use client';

import { useEffect, useState } from 'react';
import { TOKEN_LAUNCH } from '@okxmoney/shared';

/** null until a launch date is announced (see TOKEN_LAUNCH). */
const LAUNCH_MS = TOKEN_LAUNCH.at ? Date.parse(TOKEN_LAUNCH.at) : null;

function parts(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [
    { k: 'Days', v: Math.floor(s / 86400) },
    { k: 'Hours', v: Math.floor((s % 86400) / 3600) },
    { k: 'Min', v: Math.floor((s % 3600) / 60) },
    { k: 'Sec', v: s % 60 },
  ];
}

/** Time left until $OMY goes live. Renders after mount so server and client HTML match. */
export function useLaunchCountdown() {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return { ready: now !== null, live: now !== null && LAUNCH_MS !== null && now >= LAUNCH_MS, left: now === null || LAUNCH_MS === null ? 0 : LAUNCH_MS - now };
}

/** Days / hours / minutes / seconds to launch. Says "Live now" once the moment has passed. */
export function LaunchCountdown({ size = 'md', className = '' }: { size?: 'md' | 'lg'; className?: string }) {
  const { ready, live, left } = useLaunchCountdown();
  if (LAUNCH_MS === null) {
    return <p className={`chip ${className}`}><span className="status-dot" aria-hidden="true" />Coming to {TOKEN_LAUNCH.chain}</p>;
  }
  if (ready && live) {
    return <p className={`chip ${className}`}><span className="status-dot" aria-hidden="true" />Live now on {TOKEN_LAUNCH.chain}</p>;
  }
  const big = size === 'lg';
  return (
    <div className={className} role="timer" aria-label={`Launches ${TOKEN_LAUNCH.label}`}>
      <dl className="flex justify-center gap-2 sm:gap-3">
        {parts(left).map((p) => (
          <div key={p.k} className={`rounded-2xl border border-[var(--line)] bg-[var(--surface-2)] text-center ${big ? 'w-[76px] py-4 sm:w-[92px]' : 'w-[64px] py-3'}`}>
            <dd className={`mono tabular-nums text-white ${big ? 'text-[30px] sm:text-[36px]' : 'text-[22px]'}`} suppressHydrationWarning>
              {ready ? String(p.v).padStart(2, '0') : '--'}
            </dd>
            <dt className="mono-label mt-1 !text-[10px]">{p.k}</dt>
          </div>
        ))}
      </dl>
    </div>
  );
}
