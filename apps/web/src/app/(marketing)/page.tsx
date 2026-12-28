import type { Metadata } from 'next';
import { Nav } from '@/components/marketing/Nav';
import { Hero } from '@/components/marketing/Hero';
import { RailsStrip } from '@/components/marketing/RailsStrip';
import { Bento } from '@/components/marketing/Bento';
import { HowItWorks } from '@/components/marketing/HowItWorks';
import { FeeCalculator } from '@/components/marketing/FeeCalculator';
import { PricingStrip } from '@/components/marketing/PricingStrip';
import { TrustGrid } from '@/components/marketing/TrustGrid';
import { TokenSection } from '@/components/marketing/TokenSection';
import { Developers } from '@/components/marketing/Developers';
import { Faq } from '@/components/marketing/Faq';
import { FinalCta } from '@/components/marketing/FinalCta';
import { Footer } from '@/components/marketing/Footer';
import { MobileEnterBar } from '@/components/marketing/MobileEnterBar';

export const metadata: Metadata = {
  title: 'Okxmoney: Pay anyone by their @',
  description: 'Paste a username. Send money. Pay anyone by their social handle, cash out to almost any bank, and spend with a free virtual Mastercard.',
  openGraph: { title: 'Okxmoney: Pay anyone by their @', description: 'Paste a username. Send money.', type: 'website' },
};

export default function HomePage() {
  return (
    <div className="mk-root">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-full focus:bg-white focus:px-4 focus:py-2 focus:text-[var(--ink)]">Skip to content</a>
      <Nav />
      <main id="main">
        <Hero />
        <RailsStrip />
        <Bento />
        <HowItWorks />
        <FeeCalculator />
        <PricingStrip />
        <TrustGrid />
        <TokenSection />
        <Developers />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
      <MobileEnterBar />
    </div>
  );
}
