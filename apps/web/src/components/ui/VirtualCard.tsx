import { LogoMark } from './Logo';

export interface VirtualCardProps {
  last4?: string;
  holder?: string;
  frozen?: boolean;
  revealed?: { pan: string; cvv: string; exp: string } | null;
  className?: string;
}

function groupPan(pan: string) {
  return pan.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
}

/** Okxmoney virtual Mastercard: gradient edge, animated sheen, Okxmoney mark. */
export function VirtualCard({ last4 = '4821', holder = 'OKXMONEY MEMBER', frozen = false, revealed = null, className }: VirtualCardProps) {
  const number = revealed ? groupPan(revealed.pan) : `•••• •••• •••• ${last4}`;
  return (
    <div className={`vcard w-full select-none ${className ?? ''}`} aria-label={`Okxmoney virtual Mastercard ending ${revealed ? revealed.pan.slice(-4) : last4}${frozen ? ', frozen' : ''}`} role="img">
      <div className="vcard-inner" style={{ containerType: 'inline-size', filter: frozen ? 'saturate(0.2) brightness(0.8)' : undefined, transition: 'filter 300ms var(--ease)' }}>
        <div className="vcard-sheen" aria-hidden="true" />
        <div className="absolute inset-0 flex flex-col justify-between p-[7%] text-white">
          <div className="flex items-start justify-between">
            <span className="inline-flex items-center gap-1.5">
              <LogoMark size={22} />
              <span className="text-[13px] font-semibold tracking-tight">Okxmoney</span>
            </span>
            <span className="mono text-[10px] uppercase tracking-[0.12em] text-[var(--muted)]">Virtual</span>
          </div>
          <div aria-hidden="true" className="h-[18%] w-[13%] rounded-[5px] border border-white/15 bg-gradient-to-br from-white/25 to-white/5" />
          <div>
            <div className="mono whitespace-nowrap tracking-[0.06em] text-white" style={{ fontSize: 'clamp(11px, 6cqw, 20px)' }}>{number}</div>
            <div className="mt-2 flex items-end justify-between gap-2">
              <div className="min-w-0">
                <div className="mono truncate text-[10px] uppercase tracking-[0.1em] text-[var(--text-2)]">{holder}</div>
                {revealed && (
                  <div className="mono mt-1 text-[11px] text-[var(--text-2)]">EXP {revealed.exp} · CVV {revealed.cvv}</div>
                )}
              </div>
              <svg width="40" height="25" viewBox="0 0 32 20" aria-hidden="true" className="shrink-0">
                <circle cx="11.5" cy="10" r="7.5" fill="#fff" opacity="0.9" />
                <circle cx="20.5" cy="10" r="7.5" fill="#fff" opacity="0.5" />
              </svg>
            </div>
          </div>
        </div>
        {frozen && (
          <div className="absolute inset-0 grid place-items-center bg-black/35 backdrop-blur-[2px]">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-black/60 px-3 py-1.5 text-xs font-semibold text-white">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 2v20M4 6l16 12M20 6L4 18" /></svg>
              Frozen
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

export default VirtualCard;
