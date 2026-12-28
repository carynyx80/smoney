import type { Metadata } from 'next';
import Link from 'next/link';
import { Nav } from '@/components/marketing/Nav';
import { Footer } from '@/components/marketing/Footer';
import { LogoMark } from '@/components/ui/Logo';
import { ContractAddress } from '@/components/marketing/TokenSection';
import { TOKEN_LAUNCH } from '@okxmoney/shared';

export const metadata: Metadata = {
  title: `$Okxmoney is live on ${TOKEN_LAUNCH.chain} · Okxmoney`,
  description: `$Okxmoney is live on ${TOKEN_LAUNCH.chain}. Official contract: ${TOKEN_LAUNCH.address}`,
};

const POINTS = [
  { k: 'Launch', v: TOKEN_LAUNCH.label },
  { k: 'Home chain', v: 'X Layer mainnet' },
  { k: 'Buy-backs', v: '10% of fees, once real payments open' },
  { k: 'Treasury', v: '90% of fees: airdrops, marketing, running Okxmoney' },
];

export default function TokenPage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-black">
      <Nav />
      <main id="main" className="section-bg">
        <section aria-labelledby="token-h" className="mk-section">
          <div className="container-x">
            <div className="two-corner-glow relative mx-auto max-w-[760px] overflow-hidden rounded-[28px] border border-[var(--line)] px-6 py-14 text-center sm:px-12 sm:py-20">
              <LogoMark size={112} className="mx-auto" />
              <p className="mt-8 flex justify-center">
                <span className="chip"><span className="status-dot" aria-hidden="true" />Live now</span>
              </p>
              <h1 id="token-h" className="mk-h2 mt-5">$Okxmoney is live on {TOKEN_LAUNCH.chain}</h1>
              <div className="mx-auto mt-8 max-w-[620px]"><ContractAddress /></div>
              <p className="mk-lead mx-auto mt-5 max-w-[560px]">
                $Okxmoney is the Okxmoney community token. Once Okxmoney opens for real payments, 10% of every fee buys back and burns $Okxmoney, and the other 90% funds airdrops, marketing and running Okxmoney. You will never need the token to send or receive money.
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
                Check the full address above before you buy. Any other contract using this name is not ours. $Okxmoney is a community token with no promise of value, and its price can fall to zero.
              </p>
              <div className="mt-10 flex flex-col items-center justify-center gap-3 sm:flex-row">
                <Link href="/signin" className="btn btn-primary btn-lg">Start using Okxmoney</Link>
                <Link href="/#token" className="btn btn-ghost btn-lg">How the token works</Link>
              </div>
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}
