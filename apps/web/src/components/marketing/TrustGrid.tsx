import { Stagger, StaggerItem } from '@/components/ui/Reveal';
import { SectionHeading } from './SectionHeading';

const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
const ITEMS = [
  {
    title: 'Checked before money moves',
    line: 'We confirm the profile, the amount and the fee with you before anything is sent.',
    icon: <svg width="24" height="24" viewBox="0 0 24 24" {...s}><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></svg>,
  },
  {
    title: 'Refunded automatically after 30 days',
    line: 'If nobody claims a payment, it comes straight back to your balance.',
    icon: <svg width="24" height="24" viewBox="0 0 24 24" {...s}><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1" /><path d="M3 4v4.5h4.5" /><path d="M12 8v4.5l3 2" /></svg>,
  },
  {
    title: 'Card details hidden until you ask',
    line: 'Your full card number shows only when you tap reveal, then hides again.',
    icon: <svg width="24" height="24" viewBox="0 0 24 24" {...s}><path d="M3 3l18 18" /><path d="M10.6 6.1A9.6 9.6 0 0 1 12 6c5 0 8.5 4.5 9.5 6-.5.8-1.6 2.2-3.1 3.5M6.6 7.6C4.6 9 3.2 10.9 2.5 12c1 1.5 4.5 6 9.5 6 1.6 0 3-.5 4.3-1.1" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></svg>,
  },
  {
    title: 'Freeze in one tap',
    line: 'Pause your card anytime. Unfreeze just as fast. No phone calls.',
    icon: <svg width="24" height="24" viewBox="0 0 24 24" {...s}><path d="M12 2.5v19M4 7l16 10M20 7L4 17" /><path d="M9.5 4L12 6.5 14.5 4M9.5 20l2.5-2.5 2.5 2.5" /></svg>,
  },
];

/** Trust grid (spec 4.8). */
export function TrustGrid() {
  return (
    <section aria-labelledby="trust-h" className="mk-section bg-black">
      <div className="container-x">
        <SectionHeading id="trust-h" eyebrow="Safety" title="Built so your money never gets stuck" />
        <Stagger className="mt-12 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          {ITEMS.map((it) => (
            <StaggerItem key={it.title} className="min-w-0">
              <div className="card card-hover h-full p-5 sm:p-6">
                <span className="grid h-11 w-11 place-items-center rounded-xl border border-[var(--line)] bg-[var(--surface-2)] text-[var(--accent-b)]" aria-hidden="true">{it.icon}</span>
                <h3 className="mt-5 text-[16px] font-semibold leading-snug text-white sm:text-[18px]">{it.title}</h3>
                <p className="mt-2 text-[13px] leading-[1.55] text-[var(--muted)] sm:text-[14px]">{it.line}</p>
              </div>
            </StaggerItem>
          ))}
        </Stagger>
      </div>
    </section>
  );
}
