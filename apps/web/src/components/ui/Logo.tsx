/**
 * Okxmoney mark: an O made of two arcs, ivory on top and sage green below, like money passing from
 * one hand to another. Drawn on a 100×100 grid; the PNG icons in public/ are made from the same
 * shapes by scripts/make-icons.py, so change both together.
 */
export const MARK = {
  top: 'M75.9 47.73 A26 26 0 0 0 28.7 35.09',
  bottom: 'M24.1 52.27 A26 26 0 0 0 71.3 64.91',
  stroke: 13,
  ivory: '#f3eee5',
  sage: '#8db596',
} as const;

export function LogoMark({ size = 28, mono = false, className }: { size?: number; mono?: boolean; className?: string }) {
  const top = mono ? 'currentColor' : MARK.ivory;
  const bottom = mono ? 'currentColor' : MARK.sage;
  const line = { fill: 'none', strokeWidth: MARK.stroke, strokeLinecap: 'round' as const };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      aria-hidden="true"
      focusable="false"
      className={`inline-block shrink-0 ${className ?? ''}`}
    >
      <path d={MARK.top} stroke={top} {...line} />
      <path d={MARK.bottom} stroke={bottom} {...line} />
    </svg>
  );
}

export function Logo({ size = 28, withWordmark = true, className }: { size?: number; withWordmark?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${className ?? ''}`}>
      <LogoMark size={size} />
      {withWordmark ? (
        <span className="display leading-none text-white" style={{ fontSize: Math.round(size * 0.86), letterSpacing: '-0.01em' }}>Okxmoney</span>
      ) : (
        <span className="sr-only">Okxmoney</span>
      )}
    </span>
  );
}

export default Logo;
