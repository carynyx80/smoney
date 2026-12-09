import type { Metadata } from 'next';
import Link from 'next/link';
import { Nav } from '@/components/marketing/Nav';
import { Footer } from '@/components/marketing/Footer';
import { LogoMark } from '@/components/ui/Logo';
import { LaunchCountdown } from '@/components/marketing/LaunchCountdown';
import { TOKEN_LAUNCH } from '@smoney/shared';

export const metadata: Metadata = {
  title: '$SMY launches 14 December 2026 · Smoney',
  description: 'Smoney mainnet and the $SMY token go live on Elysium on 14 December 2026 at 2:00 PM UTC. 10% of every fee buys back and burns $SMY.',
};

const POINTS = [
  { k: 'Launch', v: TOKEN_LAUNCH.label },
  { k: 'Home chain', v: 'Elysium mainnet' },
  { k: 'Buy-backs', v: '10% of fees, bought on Hyperliquid and burned' },
  { k: 'Treasury', v: '90% of fees: airdrops, marketing, running Smoney' },
];

export default function TokenComingSoonPage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-black">
      <Nav />
      <main id="main" className="section-bg">
        <section aria-labelledby="token-soon-h" className="mk-section">
          <div className="container-x">
            <div className="two-corner-glow relative mx-auto max-w-[760px] overflow-hidden rounded-[28px] border border-[var(--line)] px-6 py-14 text-center sm:px-12 sm:py-20">
              <LogoMark size={112} className="mx-auto" />
              <p className="mt-8 flex justify-center">
                <span className="chip"><span className="status-dot" aria-hidden="true" />Mainnet + token launch</span>
              </p>
              <h1 id="token-soon-h" className="mk-h2 mt-5">$SMY goes live 14 December</h1>
              <p className="mono mt-4 text-[15px] text-[var(--accent-a)]">2:00 PM UTC · on Elysium</p>
              <LaunchCountdown size="lg" className="mt-8" />
              <p className="mk-lead mx-auto mt-5 max-w-[560px]">
                Smoney mainnet and the $SMY token go live together on Elysium on {TOKEN_LAUNCH.label}. From then on, 10% of every Smoney fee buys back and burns $SMY, and the other 90% funds airdrops, marketing and running Smoney. You will never need the token to send or receive money.
              </p>
              <dl className="mx-auto mt-10 grid max-w-[620px] gap-3 text-left sm:grid-cols-2">
                {POINTS.map((p) => (
                  <div key={p.k} className="rounded-2xl border border-[var(--line)] bg-[var(--surface-2)] p-4">
                    <dt className="mono-label !text-[10px]">{p.k}</dt>
                    <dd className="mt-2 text-[14px] text-white">{p.v}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-6 text-[13px] text-[var(--muted-2)]">
                There is no official contract address yet. It will be posted here and on x.com/smoneywork at launch. Ignore anyone selling $SMY before then.
              </p>
              <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link href="/signin" className="btn btn-primary btn-lg">Start using Smoney</Link>
                <Link href="/#token" className="btn btn-ghost btn-lg">How the token will work</Link>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
