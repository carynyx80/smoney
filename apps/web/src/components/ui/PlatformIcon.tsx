import type { Platform } from '@okxmoney/shared';
import { LogoMark } from './Logo';

export type IconPlatform = Platform | 'applepay' | 'googlepay' | 'mastercard';

const LABEL: Record<IconPlatform, string> = {
  x: 'X', instagram: 'Instagram', tiktok: 'TikTok', facebook: 'Facebook', telegram: 'Telegram', youtube: 'YouTube',
  github: 'GitHub', whatsapp: 'WhatsApp', okxmoney: 'Okxmoney', applepay: 'Apple Pay', googlepay: 'Google Pay', mastercard: 'Mastercard',
};

/** Simple monochrome glyphs drawn for Okxmoney (currentColor). */
export function PlatformIcon({ platform, size = 18, className, title }: { platform: IconPlatform; size?: number; className?: string; title?: string }) {
  const label = title ?? LABEL[platform] ?? platform;
  if (platform === 'okxmoney') {
    return (
      <span role="img" aria-label={label} className={className} style={{ display: 'inline-flex', width: size, height: size }}>
        <LogoMark size={size} mono />
      </span>
    );
  }
  const common = { width: size, height: size, viewBox: '0 0 24 24', role: 'img' as const, 'aria-label': label, className };
  const s = { stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  switch (platform) {
    case 'x':
      return (
        <svg {...common}>
          <path d="M5 4.5h3.6l10.4 15H15.4z" fill="currentColor" />
          <path d="M18.6 4.5l-5.4 6.2M10.6 13.8l-5.2 5.7" {...s} strokeWidth={2} />
        </svg>
      );
    case 'instagram':
      return (
        <svg {...common}>
          <rect x="3.5" y="3.5" width="17" height="17" rx="5" {...s} />
          <circle cx="12" cy="12" r="3.9" {...s} />
          <circle cx="17.2" cy="6.8" r="1.1" fill="currentColor" />
        </svg>
      );
    case 'tiktok':
      return (
        <svg {...common}>
          <path d="M14 3.8v10.9a3.8 3.8 0 1 1-3.8-3.8" {...s} strokeWidth={2.2} />
          <path d="M14 3.8c.5 2.6 2.3 4.2 5 4.4" {...s} strokeWidth={2.2} />
        </svg>
      );
    case 'facebook':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8.6" {...s} />
          <path d="M15.2 7.6h-1.6c-1.4 0-2.3.9-2.3 2.3v10.6M8.8 12.6h5.6" {...s} />
        </svg>
      );
    case 'telegram':
      return (
        <svg {...common}>
          <path d="M20.6 4.2L3.4 11c-.7.3-.7 1.3.1 1.5l4.3 1.4 1.7 5.1c.2.6 1 .8 1.4.3l2.4-2.5 4.4 3.2c.6.4 1.4.1 1.5-.6l2.6-13.1c.2-.8-.6-1.4-1.2-1.1z" {...s} />
          <path d="M7.8 13.9l9-6.2-6.6 7.1" {...s} />
        </svg>
      );
    case 'youtube':
      return (
        <svg {...common}>
          <path fillRule="evenodd" fill="currentColor" d="M3.2 8.1c.2-1.6 1.4-2.8 3-2.9C8 5 10 5 12 5s4 0 5.8.2c1.6.1 2.8 1.3 3 2.9.2 1.3.2 2.6.2 3.9s0 2.6-.2 3.9c-.2 1.6-1.4 2.8-3 2.9-1.8.2-3.8.2-5.8.2s-4 0-5.8-.2c-1.6-.1-2.8-1.3-3-2.9C3 14.6 3 13.3 3 12s0-2.6.2-3.9zM10 9v6l5.2-3z" />
        </svg>
      );
    case 'github':
      return (
        <svg {...common}>
          <path d="M9 19.5c-4 1.2-4-2-5.6-2.4M14.6 21.5v-3.2c0-.9-.1-1.5-.6-2 2.6-.3 5.2-1.2 5.2-5.6 0-1.2-.4-2.2-1.2-3 .1-.3.5-1.5-.1-3 0 0-1-.3-3.2 1.2a11 11 0 0 0-5.8 0C6.7 4.4 5.7 4.7 5.7 4.7c-.6 1.5-.2 2.7-.1 3-.8.8-1.2 1.8-1.2 3 0 4.4 2.6 5.3 5.2 5.6-.4.4-.6 1-.6 1.8v3.4" {...s} />
        </svg>
      );
    case 'whatsapp':
      return (
        <svg {...common}>
          <path d="M3.8 20.2l1.3-4.1A8.4 8.4 0 1 1 8 19z" {...s} />
          <path d="M9.2 8.4c-.4.9-.2 2.3 1.1 3.9 1.4 1.7 3 2.6 4 2.6.6 0 1.1-.4 1.3-1l-1.7-1-.8.7c-.8-.3-1.6-1-2.2-2l.6-.9-.9-1.8c-.6 0-1.2.2-1.4.5z" fill="currentColor" />
        </svg>
      );
    case 'applepay':
      return (
        <svg {...common}>
          <path fill="currentColor" d="M16.4 12.7c0-2.1 1.7-3 1.8-3.1-1-1.4-2.5-1.6-3-1.6-1.3-.1-2.5.8-3.1.8-.7 0-1.7-.8-2.7-.8-1.4 0-2.7.8-3.4 2.1-1.5 2.5-.4 6.3 1 8.3.7 1 1.5 2.1 2.6 2.1 1-.1 1.4-.7 2.7-.7 1.2 0 1.6.7 2.7.7s1.8-1 2.5-2c.8-1.2 1.1-2.3 1.1-2.4 0 0-2.2-.8-2.2-3.4zM14.4 6.5c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .1 1.9-.5 2.5-1.2z" />
        </svg>
      );
    case 'googlepay':
      return (
        <svg {...common}>
          <path d="M20 11.6h-7.6M20 11.6a8 8 0 1 1-2.4-5.5" {...s} strokeWidth={2.4} />
        </svg>
      );
    case 'mastercard':
      return (
        <svg {...common} viewBox="0 0 32 20">
          <circle cx="11.5" cy="10" r="7.5" fill="currentColor" opacity="0.95" />
          <circle cx="20.5" cy="10" r="7.5" fill="currentColor" opacity="0.55" />
        </svg>
      );
    default:
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" {...s} />
        </svg>
      );
  }
}

export default PlatformIcon;
