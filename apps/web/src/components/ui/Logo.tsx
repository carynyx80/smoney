/** Smoney mark: the official S-in-a-ring logo (public/logo-mark-*.png). */
export function LogoMark({ size = 28, className }: { size?: number; mono?: boolean; className?: string }) {
  const src = size > 96 ? '/logo-mark-512.png' : size > 40 ? '/logo-mark-256.png' : '/logo-mark-128.png';
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      decoding="async"
      className={`inline-block shrink-0 select-none rounded-full ${className ?? ''}`}
      style={{ width: size, height: size }}
    />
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
