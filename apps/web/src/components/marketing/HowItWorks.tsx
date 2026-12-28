import { PlatformIcon } from '@/components/ui/PlatformIcon';
import { Reveal } from '@/components/ui/Reveal';
import { SectionHeading } from './SectionHeading';

const STEPS = [
  {
    n: '01',
    title: 'Sign in with a social account',
    line: 'Use X, Instagram, TikTok or Facebook. Your username becomes your Okxmoney name.',
    visual: (
      <div className="flex gap-2">
        {(['x', 'instagram', 'tiktok', 'facebook'] as const).map((p) => (
          <span key={p} className="grid h-10 w-10 place-items-center rounded-full border border-[var(--line)] bg-[var(--surface-2)] text-white"><PlatformIcon platform={p} size={16} /></span>
        ))}
      </div>
    ),
  },
  {
    n: '02',
    title: 'Add money',
    line: 'Apple Pay, Google Pay, a card or a bank transfer. Your balance is in dollars.',
    visual: (
      <div className="flex flex-wrap gap-2">
        {['Apple Pay', 'Google Pay', 'Card', 'Bank'].map((m) => (
          <span key={m} className="rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-3 py-1.5 text-[12px] text-[var(--text-2)]">{m}</span>
        ))}
      </div>
    ),
  },
  {
    n: '03',
    title: 'Paste a username and send',
    line: 'Pick the right profile, slide to send. They get it now, or claim it later.',
    visual: (
      <div className="mono flex h-10 items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--surface-2)] pl-4 pr-1 text-[13px] text-white">
        @jordanlee
        <span className="ml-auto grid h-8 w-8 place-items-center rounded-full bg-white text-[var(--ink)]">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h13M13 6l6 6-6 6" /></svg>
        </span>
      </div>
    ),
  },
];

/** How it works (spec 4.5). Gradient connector horizontal on desktop, vertical on mobile. */
export function HowItWorks() {
  return (
    <section id="how-it-works" aria-labelledby="how-h" className="mk-section scroll-mt-24 bg-black">
      <div className="container-x">
        <SectionHeading id="how-h" eyebrow="How it works" title="Three steps. No account numbers." lead="If you can copy a username, you can send money with Okxmoney." center />
        <div className="relative mt-14 lg:mt-20">
          {/* connectors */}
          <span aria-hidden="true" className="absolute left-[calc(16.66%+28px)] right-[calc(16.66%+28px)] top-7 hidden h-px lg:block" style={{ background: 'linear-gradient(90deg, var(--accent-a), var(--accent-b))', opacity: 0.6 }} />
          <span aria-hidden="true" className="absolute bottom-10 left-7 top-14 w-px lg:hidden" style={{ background: 'linear-gradient(180deg, var(--accent-a), var(--accent-b))', opacity: 0.6 }} />
          <ol className="relative grid gap-10 lg:grid-cols-3 lg:gap-8">
          {STEPS.map((s, i) => (
            <Reveal as="li" key={s.n} delay={i * 0.06} className="relative flex gap-5 lg:flex-col lg:items-center lg:text-center">
              <span className="mono relative z-10 grid h-14 w-14 shrink-0 place-items-center rounded-full border border-[var(--line-strong)] bg-[var(--surface-1)] text-[18px] font-medium text-white">
                {s.n}
              </span>
              <div className="min-w-0 lg:flex lg:flex-col lg:items-center">
                <h3 className="text-[20px] font-semibold text-white lg:mt-6">{s.title}</h3>
                <p className="mt-2 max-w-[340px] text-[15px] leading-[1.55] text-[var(--muted)]">{s.line}</p>
                <div className="mt-5">{s.visual}</div>
              </div>
            </Reveal>
          ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
