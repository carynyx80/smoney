import { useId } from 'react';

/** Smoney mark: an open "@" ring wrapped around an S. Original artwork. */
export function LogoMark({ size = 28, mono = false, className }: { size?: number; mono?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '');
  const stroke = mono ? 'currentColor' : `url(#sm-g-${id})`;
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true" className={className}>
      {!mono && (
        <defs>
          <linearGradient id={`sm-g-${id}`} x1="3" y1="3" x2="29" y2="29" gradientUnits="userSpaceOnUse">
            <stop stopColor="#9b5cff" />
            <stop offset="1" stopColor="#19f0a0" />
          </linearGradient>
        </defs>
      )}
      {/* open @ ring with a tail */}
      <path d="M26.2 22.4A12 12 0 1 1 28 16v1.6c0 2-1.4 3.4-3.2 3.4-1.4 0-2.4-.8-2.8-2" stroke={stroke} strokeWidth="2.6" strokeLinecap="round" />
      {/* the S */}
      <path d="M19.6 11.6c-.8-1.1-2.1-1.7-3.6-1.7-2.1 0-3.6 1.1-3.6 2.7 0 3.7 7.4 2.2 7.4 6 0 1.7-1.6 2.9-3.8 2.9-1.7 0-3.1-.7-3.9-1.9" stroke={mono ? 'currentColor' : '#fff'} strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

export function Logo({ size = 28, withWordmark = true, className }: { size?: number; withWordmark?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 ${className ?? ''}`}>
      <LogoMark size={size} />
      {withWordmark ? (
        <span className="font-semibold tracking-tight text-white" style={{ fontSize: Math.round(size * 0.68) }}>Smoney</span>
      ) : (
        <span className="sr-only">Smoney</span>
      )}
    </span>
  );
}

export default Logo;
