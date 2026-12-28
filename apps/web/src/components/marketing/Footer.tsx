import Link from 'next/link';
import { AFFILIATION_NOTE, TOKEN_LAUNCH, COMPLIANCE_NOTE } from '@okxmoney/shared';
import { Logo } from '@/components/ui/Logo';
import { PlatformIcon } from '@/components/ui/PlatformIcon';

const COLS: { title: string; links: { label: string; href: string }[] }[] = [
  { title: 'Product', links: [
    { label: 'How it works', href: '/#how-it-works' }, { label: 'Card', href: '/#card' }, { label: 'Pricing', href: '/#pricing' }, { label: 'Burn tracker', href: '/burn' },
  ] },
  { title: 'Developers', links: [
    { label: 'Docs', href: '/docs' }, { label: 'API keys', href: '/app/developers' }, { label: 'OpenAPI', href: '/sm-api/openapi.json' }, { label: 'llms.txt', href: '/llms.txt' },
  ] },
  { title: 'Company', links: [
    { label: 'Token', href: '/token' }, { label: 'FAQ', href: '/#faq' }, { label: 'Contact', href: 'https://x.com/okxmoneyink' },
  ] },
  { title: 'Legal', links: [
    { label: 'Terms', href: '/docs#terms' }, { label: 'Privacy', href: '/docs#privacy' }, { label: 'Compliance', href: '/docs#compliance' },
  ] },
];

const SOCIAL = [
  { p: 'x' as const, label: 'Okxmoney on X (@okxmoneyink)', href: 'https://x.com/okxmoneyink' },
];

/** Footer (spec 4.13). */
export function Footer() {
  return (
    <footer className="relative border-t border-[var(--line)] bg-black pb-28 pt-16 md:pb-12">
      <div className="container-x">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,2fr)]">
          <div className="min-w-0">
            <Logo size={30} />
            <p className="mt-4 max-w-[320px] text-[14px] leading-[1.6] text-[var(--muted)]">Pay anyone by their @. Social money for everyone.</p>
            <ul className="mt-6 flex gap-2">
              {SOCIAL.map((s) => (
                <li key={s.p}>
                  <a href={s.href} target="_blank" rel="noopener noreferrer" aria-label={s.label} className="icon-btn text-[var(--muted)] hover:text-white" style={{ width: 44, height: 44 }}>
                    <PlatformIcon platform={s.p} size={17} title={s.label} />
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-8 sm:grid-cols-4">
            {COLS.map((c) => (
              <div key={c.title} className="min-w-0">
                <h2 className="mono-label">{c.title}</h2>
                <ul className="mt-4 flex flex-col gap-1">
                  {c.links.map((l) => (
                    <li key={l.label}>
                      <Link href={l.href} className="inline-flex min-h-[36px] items-center text-[14px] text-[var(--muted)] transition-colors hover:text-white">{l.label}</Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="mt-14 border-t border-[var(--line)] pt-8">
          <p className="max-w-[760px] text-[13px] leading-[1.6] text-[var(--muted)]">{AFFILIATION_NOTE}</p>
          <p className="mt-3 max-w-[760px] text-[13px] leading-[1.6] text-[var(--muted)]">{COMPLIANCE_NOTE}</p>
          <p className="mt-3 max-w-[760px] text-[12px] leading-[1.6] text-[var(--muted-2)]">
            Balances are held as USDC, a digital dollar (1 USDC = 1 US dollar). $Okxmoney is a community token with no promise of value; it is not needed to use Okxmoney. Not available in sanctioned countries.
          </p>
          <p className="mt-3 max-w-[760px] text-[12px] leading-[1.6] text-[var(--muted-2)]">
            $Okxmoney contract on {TOKEN_LAUNCH.chain}: <span className="mono break-all text-[var(--muted)]">{TOKEN_LAUNCH.address}</span>
          </p>
          <p className="mono mt-6 text-[12px] text-[var(--muted-2)]">© {new Date().getFullYear()} Okxmoney. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}
