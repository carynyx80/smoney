import { PlatformIcon, type IconPlatform } from '@/components/ui/PlatformIcon';

const RAILS: { p: IconPlatform; label: string }[] = [
  { p: 'x', label: 'X' }, { p: 'instagram', label: 'Instagram' }, { p: 'tiktok', label: 'TikTok' }, { p: 'facebook', label: 'Facebook' },
  { p: 'telegram', label: 'Telegram' }, { p: 'youtube', label: 'YouTube' }, { p: 'github', label: 'GitHub' }, { p: 'whatsapp', label: 'WhatsApp' },
  { p: 'applepay', label: 'Apple Pay' }, { p: 'googlepay', label: 'Google Pay' }, { p: 'mastercard', label: 'Mastercard' },
];

/** "Works with" strip under the hero (spec 4.3). */
export function RailsStrip() {
  return (
    <section aria-label="Works with" className="border-y border-[var(--line)] bg-black py-8">
      <div className="container-x flex flex-col items-center gap-5 lg:flex-row lg:gap-10">
        <p className="mono-label shrink-0">Works with</p>
        <ul className="rails flex flex-wrap items-center justify-center gap-x-7 gap-y-4 lg:justify-between lg:flex-1">
          {RAILS.map((r) => (
            <li key={r.p}>
              <span className="rail flex items-center gap-2 text-white" title={r.label}>
                <PlatformIcon platform={r.p} size={r.p === 'mastercard' ? 26 : 20} title={r.label} />
                <span className="hidden text-[13px] font-medium sm:inline">{r.label}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
