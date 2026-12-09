import type { Metadata } from 'next';
import { Nav } from '@/components/marketing/Nav';
import { Footer } from '@/components/marketing/Footer';
import { BurnTracker } from '@/components/marketing/BurnTracker';

export const metadata: Metadata = {
  title: '$SMY burn tracker · Smoney',
  description: 'Live $SMY buy-back and burn: total burned, USD spent, 7-day chart and every burn on Elysium with explorer links.',
};

export default function BurnPage() {
  return (
    <div className="min-h-screen overflow-x-clip bg-black">
      <Nav />
      <main id="main" className="section-bg">
        <BurnTracker />
      </main>
      <Footer />
    </div>
  );
}
