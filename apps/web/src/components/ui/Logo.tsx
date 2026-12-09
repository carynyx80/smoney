/**
 * Smoney mark, "Send": a small dot (the sender) joined by an S-shaped path to a larger sage-green dot
 * (the person paid). Drawn on a 100×100 grid; the PNG icons in public/ are made from the same shapes
 * by scripts/make-icons.py, so change both together.
 */
export const MARK = {
  path: 'M29 33.5 C71 25.5 27 69.5 61 61.5',
  stroke: 7,
  from: { cx: 24, cy: 27.5, r: 10 },
  to: { cx: 71, cy: 67.5, r: 15 },
  ivory: '#f3eee5',
  sage: '#8db596',
} as const;

export function LogoMark({ size = 28, mono = false, className }: { size?: number; mono?: boolean; className?: string }) {
  const line = mono ? 'currentColor' : MARK.ivory;
  const end = mono ? 'currentColor' : MARK.sage;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      aria-hidden="true"
      focusable="false"
      className={`inline-block shrink-0 ${className ?? ''}`}
    >
      <path d={MARK.path} fill="none" stroke={line} strokeWidth={MARK.stroke} strokeLinecap="round" />
      <circle {...MARK.from} fill={line} />
      <circle {...MARK.to} fill={end} />
    </svg>
  );
}

export function Logo({ size = 28, withWordmark = true, className }: { size?: number; withWordmark?: boolean; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 ${className ?? ''}`}>
      <LogoMark size={size} />
      {withWordmark ? (
        <span className="display leading-none text-white" style={{ fontSize: Math.round(size * 0.86), letterSpacing: '-0.01em' }}>Smoney</span>
      ) : (
        <span className="sr-only">Smoney</span>
      )}
    </span>
  );
}

export default Logo;
