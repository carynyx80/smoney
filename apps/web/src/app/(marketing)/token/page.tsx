import type { Metadata } from 'next';
import Link from 'next/link';
import { Nav } from '@/components/marketing/Nav';
import { Footer } from '@/components/marketing/Footer';
import { LogoMark } from '@/components/ui/Logo';

export const metadata: Metadata = {
  title: '$SMONEY token: coming soon · Smoney',
  description: 'The $SMONEY token is coming soon. It will live on Elysium, with fee buy-backs on Hyperliquid and a share of every fee for stakers.',
};

const POINTS = [
  { k: 'Home chain', v: 'Elysium mainnet' },
  { k: 'Buy-backs', v: '40% of fees, bought on Hyperliquid and burned' },
  { k: 'Stakers', v: '30% of fees, paid weekly' },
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
                <span className="chip"><span className="status-dot" aria-hidden="true" />Coming soon</span>
              </p>
              <h1 id="token-soon-h" className="mk-h2 mt-5">$SMONEY is coming soon</h1>
              <p className="mk-lead mx-auto mt-5 max-w-[560px]">
                The token is not live yet. When it launches, every Smoney fee will help buy back and burn $SMONEY, and people who stake will earn a share. You will never need the token to send or receive money.
              </p>
              <dl className="mx-auto mt-10 grid max-w-[620px] gap-3 text-left sm:grid-cols-3">
                {POINTS.map((p) => (
                  <div key={p.k} className="rounded-2xl border border-[var(--line)] bg-[var(--surface-2)] p-4">
                    <dt className="mono-label !text-[10px]">{p.k}</dt>
                    <dd className="mt-2 text-[14px] text-white">{p.v}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-6 text-[13px] text-[var(--muted-2)]">
                There is no official contract address yet. Ignore anyone selling $SMONEY before launch.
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
