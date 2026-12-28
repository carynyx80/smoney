import type { Metadata } from 'next';
import Link from 'next/link';
import { AIRDROP, TOKEN_LAUNCH } from '@okxmoney/shared';
import { Nav } from '@/components/marketing/Nav';
import { Footer } from '@/components/marketing/Footer';
import { AirdropPublic } from '@/components/airdrop/Airdrop';

export const metadata: Metadata = {
  title: `Airdrop: $${AIRDROP.poolUsd.toLocaleString('en-US')} for ${AIRDROP.winners} beta testers · Okxmoney`,
  description: `Try the Okxmoney beta with test money, finish tasks, and the top ${AIRDROP.winners} split $${AIRDROP.poolUsd.toLocaleString('en-US')}. Funded by ${AIRDROP.source}.`,
};

export default function AirdropPage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-black">
      <Nav />
      <main id="main" className="section-bg">
        <section className="mk-section !pt-[120px] sm:!pt-[140px]">
          <div className="container-x mx-auto max-w-[1040px]">
            <h1 className="mk-h2">The Okxmoney beta airdrop</h1>
            <p className="mk-lead mt-4 max-w-[620px]">
              Use Okxmoney with test money, finish the tasks, post about it, and climb the leaderboard. The top {AIRDROP.winners} each get ${AIRDROP.perWinnerUsd} in real USDC, paid from {AIRDROP.source}.
            </p>
            <p className="mt-4 text-[14px] text-[var(--muted)]">The $Okxmoney token is <Link href="/token" className="text-white underline underline-offset-4">live on {TOKEN_LAUNCH.chain}</Link>. Prizes are paid in USDC, not $Okxmoney.</p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/signin" className="btn btn-primary btn-lg">Join the beta<span className="arrow" aria-hidden>→</span></Link>
              <a href="https://x.com/okxmoneyink" target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-lg">Follow @okxmoneyink for updates</a>
            </div>
            <div className="mt-10"><AirdropPublic /></div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
