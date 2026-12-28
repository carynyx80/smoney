'use client';
import Link from 'next/link';

import { motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { EnterAppButton } from '@/components/intro/EnterAppButton';
import { VirtualCard } from '@/components/ui/VirtualCard';
import { TOKEN_LAUNCH } from '@okxmoney/shared';
import { HeroDemo } from './HeroDemo';
import { LaunchNote } from './LaunchNote';
import { ContractAddress } from './TokenSection';

const EASE = [0.2, 0.8, 0.2, 1] as const;

export function Hero() {
  const reduced = useReducedMotion();
  const { scrollY } = useScroll();
  const blobY = useTransform(scrollY, (v) => (reduced ? 0 : v * 0.2));
  const blobY2 = useTransform(scrollY, (v) => (reduced ? 0 : v * -0.12));

  const rise = (i: number) =>
    reduced ? {} : { initial: { opacity: 0, y: 24 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.8, ease: EASE, delay: 0.1 + i * 0.06 } };

  return (
    <section id="hero" className="relative overflow-x-clip pb-16 pt-[120px] sm:pt-[140px] lg:pb-24 lg:pt-[160px]">
      {/* parallax glow blobs */}
      <motion.div aria-hidden="true" className="mk-blob" style={{ y: blobY, width: 620, height: 620, right: '-12%', top: -80, background: 'radial-gradient(closest-side, rgba(200,162,107,0.55), transparent)' }} />
      <motion.div aria-hidden="true" className="mk-blob" style={{ y: blobY2, width: 480, height: 480, left: '-14%', bottom: 40, opacity: 0.3, background: 'radial-gradient(closest-side, rgba(141,181,150,0.45), transparent)' }} />

      <div className="container-x relative">
        <div className="grid items-center gap-y-14 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:gap-x-[clamp(32px,4vw,96px)]">
          {/* copy */}
          <div className="min-w-0">
            <motion.div {...rise(0)}>
              <Link href="/token" className="chip transition-colors hover:border-[var(--line-strong)] hover:text-white">
                <span className="status-dot" aria-hidden="true" />
                $Okxmoney is live on {TOKEN_LAUNCH.chain}
                <span aria-hidden="true">→</span>
              </Link>
            </motion.div>
            <motion.h1
              {...rise(1)}
              className="mt-6 font-semibold text-white"
              style={{ fontSize: 'clamp(44px, 7vw, 76px)', lineHeight: 1.02, letterSpacing: '-0.02em' }}
            >
              Pay anyone by their <span className="grad-text">@</span>.
            </motion.h1>
            <motion.p {...rise(2)} className="mt-6 max-w-[520px] text-[17px] leading-[1.55] text-[var(--muted)] sm:text-[18px]">
              Paste a username, pick the right profile and send dollars in seconds. If they are not on Okxmoney yet, the money waits safely until they sign in.
            </motion.p>
            <motion.div {...rise(3)} className="mt-8 flex flex-wrap items-center gap-3">
              <EnterAppButton size="lg" />
              <a href="#how-it-works" className="btn btn-ghost btn-lg">See how it works</a>
            </motion.div>
            <motion.div {...rise(3)}><LaunchNote className="mt-6 max-w-[520px]" /></motion.div>
            <motion.div {...rise(4)} className="mt-8 max-w-[520px]"><ContractAddress /></motion.div>
            <motion.ul {...rise(4)} className="mono mt-10 flex flex-wrap gap-x-6 gap-y-3 text-[12px] uppercase tracking-[0.08em] text-[var(--muted-2)]">
              {['0 wallets to set up', 'Dollars in, any bank out', 'Mastercard included'].map((p) => (
                <li key={p} className="flex items-center gap-2">
                  <span aria-hidden="true" className="h-1 w-1 rounded-full bg-[var(--accent-b)]" />
                  {p}
                </li>
              ))}
            </motion.ul>
          </div>

          {/* visual */}
          <motion.div
            className="relative mx-auto w-full max-w-[400px] min-w-0 lg:max-w-[420px]"
            initial={reduced ? false : { opacity: 0, y: 32 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.9, ease: EASE, delay: 0.2 }}
          >
            <div aria-hidden="true" className="absolute -inset-10 -z-10 rounded-[60px]" style={{ background: 'radial-gradient(ellipse 70% 60% at 60% 35%, rgba(200,162,107,0.35), transparent 70%)' }} />
            <div aria-hidden="true" className="absolute -bottom-16 -left-16 -z-10 h-64 w-64 rounded-full" style={{ background: 'radial-gradient(closest-side, rgba(141,181,150,0.22), transparent)' }} />
            <div
              className="two-corner-glow relative mx-auto h-[540px] w-full max-w-[340px] rounded-[36px] border border-[var(--line-strong)] p-4 pt-5 sm:h-[560px] sm:max-w-[360px]"
              style={{ boxShadow: 'var(--shadow-float), var(--shadow-float-lg)' }}
            >
              <div aria-hidden="true" className="mx-auto mb-4 h-1.5 w-20 rounded-full bg-white/10" />
              <div className="h-[calc(100%-26px)]">
                <HeroDemo />
              </div>
              <p className="sr-only">Animation: typing the username jordanlee, picking the X profile, sending $25 and getting an Okxmoney virtual Mastercard.</p>
            </div>
            {/* floating card */}
            <motion.div
              className="absolute -right-24 top-16 -z-[1] hidden w-[230px] xs:block sm:-right-28 sm:w-[250px] lg:-right-32"
              style={{ rotate: 8 }}
              animate={reduced ? undefined : { rotate: [8, 4.5, 8], y: [0, -12, 0] }}
              transition={{ duration: 6, ease: 'easeInOut', repeat: Infinity }}
            >
              <VirtualCard last4="7310" holder="OKXMONEY MEMBER" />
            </motion.div>
          </motion.div>
        </div>
      </div>
      <div aria-hidden="true" className="fade-to-black pointer-events-none absolute inset-x-0 bottom-0 h-40" />
    </section>
  );
}

export default Hero;
