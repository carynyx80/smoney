'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import { Reveal } from '@/components/ui/Reveal';

const CURL = `curl https://www.okxmoney.ink/sm-api/v1/payments \\
  -H "Authorization: Bearer sm_test_..." \\
  -H "Idempotency-Key: 4f1c2a9e-..." \\
  -H "Content-Type: application/json" \\
  -d '{
    "to": { "platform": "x", "handle": "jordanlee" },
    "amount": "25.00",
    "currency": "USDC",
    "note": "Thanks for the design"
  }'`;

const SDK = `import { Okxmoney } from '@okxmoney/sdk';

const okxmoney = new Okxmoney(process.env.OKXMONEY_API_KEY);

const payment = await okxmoney.payments.create({
  to: { platform: 'tiktok', handle: 'maria.lopez' },
  amount: '25.00',
  note: 'Thanks for the clip',
  idempotencyKey: crypto.randomUUID(),
});
// payment.status: 'completed' | 'pending_claim'`;

const RESPONSE = `{
  "id": "pay_8Jk2mQ4x",
  "object": "payment",
  "status": "pending_claim",
  "amount": "25.00",
  "fee": "0.25",
  "currency": "USDC",
  "to": { "platform": "x", "handle": "jordanlee" },
  "claim_url": "https://www.okxmoney.ink/claim/cl_...",
  "expires_at": "2027-01-08T12:00:00Z",
  "created_at": "2026-12-09T12:00:00Z"
}`;

const BULLETS = [
  ['Pay by username', 'Send to any X, TikTok, Instagram or GitHub handle with one call.'],
  ['Payment links', 'Fixed, open or Tip me links you can share anywhere.'],
  ['Tip me buttons', 'Drop one script tag on your site for a "Tip with Okxmoney" button.'],
  ['Webhooks', 'Signed events for created, claimed and refunded payments.'],
  ['Sandbox', 'Test keys with $10,000 of fake money. Nothing real moves.'],
];

/** Developers section (spec 4.10). */
export function Developers() {
  const [tab, setTab] = useState<'curl' | 'sdk'>('curl');
  const base = useId();
  return (
    <section id="developers" aria-labelledby="dev-h" className="mk-section scroll-mt-24 bg-black">
      <div className="container-x grid gap-12 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-center lg:gap-16">
        <div className="min-w-0">
          <Reveal><p className="mono-label mb-4">Developers</p></Reveal>
          <Reveal delay={0.06}><h2 id="dev-h" className="mk-h2">Add Okxmoney to your app in minutes</h2></Reveal>
          <Reveal delay={0.12}>
            <ul className="mt-8 flex flex-col gap-4">
              {BULLETS.map(([t, d]) => (
                <li key={t} className="flex gap-3">
                  <svg className="mt-1 shrink-0 text-[var(--accent-b)]" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                  <span><span className="font-semibold text-white">{t}.</span> <span className="text-[var(--muted)]">{d}</span></span>
                </li>
              ))}
            </ul>
          </Reveal>
          <Reveal delay={0.18}>
            <div className="mt-9 flex flex-wrap gap-3">
              <Link href="/app/developers" className="btn btn-primary btn-lg">
                Get API keys
                <svg className="arrow" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
              </Link>
              <Link href="/docs" className="btn btn-ghost btn-lg">Read the docs</Link>
            </div>
          </Reveal>
        </div>

        <Reveal delay={0.1} className="min-w-0">
          <div className="overflow-hidden rounded-[20px] border border-[var(--line-strong)] bg-[var(--surface-1)]" style={{ boxShadow: 'var(--shadow-float)' }}>
            <div className="flex items-center gap-3 border-b border-[var(--line)] px-4 py-2.5">
              <span className="flex gap-1.5" aria-hidden="true">
                <span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" /><span className="h-2.5 w-2.5 rounded-full bg-white/15" />
              </span>
              <div role="tablist" aria-label="Code example" className="flex gap-1">
                {(['curl', 'sdk'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="tab"
                    id={`${base}-${t}`}
                    aria-selected={tab === t}
                    aria-controls={`${base}-code`}
                    onClick={() => setTab(t)}
                    className={`mono min-h-[36px] rounded-full px-3 text-[12px] transition-colors ${tab === t ? 'bg-white/10 text-white' : 'text-[var(--muted)] hover:text-white'}`}
                  >
                    {t === 'curl' ? 'cURL' : 'JS SDK'}
                  </button>
                ))}
              </div>
              <span className="mono ml-auto hidden text-[11px] text-[var(--muted-2)] sm:inline">POST /v1/payments</span>
            </div>
            <div id={`${base}-code`} role="tabpanel" aria-labelledby={`${base}-${tab}`} className="overflow-x-auto" data-lenis-prevent tabIndex={0}>
              <pre className="mono m-0 p-5 text-[12.5px] leading-[1.7] text-[var(--text-2)]"><code>{tab === 'curl' ? CURL : SDK}</code></pre>
            </div>
            <div className="border-t border-[var(--line)]">
              <p className="mono-label px-5 pt-4">Response · 201</p>
              <div className="overflow-x-auto" data-lenis-prevent tabIndex={0} aria-label="Sample response">
                <pre className="mono m-0 px-5 pb-5 pt-3 text-[12.5px] leading-[1.7] text-[var(--success)]"><code>{RESPONSE}</code></pre>
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
