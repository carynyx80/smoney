import { EnterAppButton } from '@/components/intro/EnterAppButton';
import { Reveal } from '@/components/ui/Reveal';

/** Final CTA on glow band (spec 4.12). */
export function FinalCta() {
  return (
    <section aria-labelledby="cta-h" className="glow-band relative overflow-hidden">
      <div className="container-x py-[clamp(80px,12vw,160px)] text-center">
        <Reveal><h2 id="cta-h" className="mx-auto max-w-[760px] font-semibold text-white" style={{ fontSize: 'clamp(34px, 5.5vw, 64px)', lineHeight: 1.05, letterSpacing: '-0.015em' }}>Your username is your bank.</h2></Reveal>
        <Reveal delay={0.06}><p className="mk-lead mx-auto mt-5">Paste a name. Send money. It takes less than a minute to start.</p></Reveal>
        <Reveal delay={0.12}><div className="mt-9 flex justify-center"><EnterAppButton size="lg" /></div></Reveal>
      </div>
    </section>
  );
}
