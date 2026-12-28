import { Stagger, StaggerItem } from '@/components/ui/Reveal';
import { CountUp } from '@/components/ui/CountUp';

const STATS = [
  { big: <CountUp value={0} prefix="$" />, label: 'to join' },
  { big: <CountUp value={0} suffix="%" />, label: 'to send to other Okxmoney users' },
  { big: <CountUp value={1} suffix="%" />, label: 'to send to someone new or cash out' },
  { big: <span className="mono">Free</span>, label: 'virtual Mastercard' },
];

/** Pricing strip on the glow band (spec 4.7). */
export function PricingStrip() {
  return (
    <section aria-label="Pricing" className="bg-black pb-[clamp(64px,10vw,128px)]">
      <div className="container-x">
        <div className="glow-band relative overflow-hidden rounded-[24px] border border-[var(--line)] px-5 py-12 sm:px-10 sm:py-16">
          <Stagger className="grid grid-cols-2 gap-x-4 gap-y-10 lg:grid-cols-4">
            {STATS.map((s, i) => (
              <StaggerItem key={i} className="min-w-0 text-center">
                <div className="text-[clamp(36px,5.5vw,60px)] font-medium leading-none text-white">{s.big}</div>
                <p className="mx-auto mt-3 max-w-[200px] text-[14px] leading-snug text-[var(--muted)]">{s.label}</p>
              </StaggerItem>
            ))}
          </Stagger>
          <div className="grad-divider mx-auto mt-12 max-w-[640px] opacity-60" aria-hidden="true" />
          <p className="mono mx-auto mt-6 max-w-[760px] text-center text-[12px] uppercase leading-relaxed tracking-[0.08em] text-[var(--muted-2)]">
            Min $1 per payment · Max $1,000 (or $10,000 verified) · Card spend up to $2,000/month on Free
          </p>
        </div>
      </div>
    </section>
  );
}
