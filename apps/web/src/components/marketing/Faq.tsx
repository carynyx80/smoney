import { Accordion } from '@/components/ui/Accordion';
import { Reveal } from '@/components/ui/Reveal';
import { SectionHeading } from './SectionHeading';

const FAQ = [
  { q: 'How do I sign up?', a: 'Tap Enter App and sign in with X, Instagram, TikTok or Facebook. That is it. Your username becomes your Okxmoney name, so friends can find you right away.' },
  { q: 'How do I pay someone who is not on Okxmoney?', a: 'Paste their username, pick the right profile and send. We hold the money safely and send them a claim link. They sign in with that same social account to get it.' },
  { q: 'What if they never claim?', a: 'If a payment is not claimed within 30 days, it comes back to your balance automatically, fee included. We remind them a few times before that.' },
  { q: 'How do I add money?', a: 'Use Apple Pay, Google Pay, a debit or credit card, or a bank transfer. You can also send digital dollars from another app. Your balance is always shown in US dollars.' },
  { q: 'How do I cash out?', a: 'Pick your country, add your bank or mobile money details once, and cash out. You see the exact amount you will receive before you confirm.' },
  { q: 'Which countries?', a: 'You can send to people in 150+ countries. Cash-out to local banks is available in a growing list of countries, including Nigeria, Ghana, Kenya, South Africa, the US, the UK, the EU, Mexico, Brazil, India and the Philippines.' },
  { q: 'How much does it cost?', a: 'Joining is free. Sending to other Okxmoney users is free. Sending to someone new or cashing out costs 1% (minimum $0.10). The virtual card is free.' },
  { q: 'Is there a card?', a: 'Yes. Every verified member can get a free virtual Mastercard, add it to Apple Pay or Google Pay and spend their balance anywhere Mastercard works.' },
  { q: 'Is my money safe?', a: 'Every payment is checked with you before it moves, unclaimed money is refunded automatically, and you can freeze your card in one tap. Cash-out and cards are provided by licensed partners.' },
  { q: 'What is $Okxmoney?', a: 'It is the community token, live on X Layer. The official contract address is on the Token page. Once Okxmoney opens for real payments, 10% of every fee buys back and burns $Okxmoney. You never need it to use Okxmoney.' },
];

/** FAQ (spec 4.11). */
export function Faq() {
  return (
    <section id="faq" aria-labelledby="faq-h" className="mk-section scroll-mt-24 bg-black">
      <div className="container-x grid gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
        <SectionHeading id="faq-h" eyebrow="FAQ" title="Questions, answered" lead="Still stuck? Reach us any time from the app's Settings page." />
        <Reveal delay={0.1} className="min-w-0">
          <Accordion items={FAQ} />
        </Reveal>
      </div>
    </section>
  );
}
