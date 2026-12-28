import type { Metadata } from 'next';
import Link from 'next/link';
import { API_RATE_LIMIT_PER_MIN, API_SCOPES, WEBHOOK_EVENTS, WEBHOOK_TOLERANCE_SECONDS } from '@okxmoney/shared';
import { PublicShell } from '@/components/app/PublicShell';
import { API_URL } from '@/lib/api';
import '@/components/app/app.css';

export const metadata: Metadata = {
  title: 'Okxmoney API docs',
  description: 'Send and accept payments by social username. REST API, webhooks, sandbox and JS SDK.',
};

const BASE = `${API_URL.replace(/\/$/, '')}/v1`;

const ENDPOINTS: [string, string, string, string][] = [
  ['POST', '/v1/payments', 'payments:write', 'Send money to a username (Idempotency-Key required)'],
  ['GET', '/v1/payments', 'read', 'List payments (cursor pagination)'],
  ['GET', '/v1/payments/{id}', 'read', 'Get one payment'],
  ['POST', '/v1/payments/{id}/cancel', 'payments:write', 'Cancel an unclaimed payment (full refund)'],
  ['POST', '/v1/lookup', 'read', 'Find people by username, profile link or phone'],
  ['GET', '/v1/balance', 'read', 'Your balance'],
  ['POST', '/v1/payment-links', 'links:write', 'Create a fixed, open or Tip me link'],
  ['GET', '/v1/payment-links', 'read', 'List payment links'],
  ['DELETE', '/v1/payment-links/{id}', 'links:write', 'Turn off a link'],
  ['POST', '/v1/checkouts', 'payments:write', 'Create a hosted "Pay with Okxmoney" checkout'],
  ['GET', '/v1/checkouts/{id}', 'read', 'Get checkout status'],
  ['POST', '/v1/webhooks', 'webhooks:write', 'Add a webhook endpoint (secret returned once)'],
  ['GET', '/v1/webhooks', 'read', 'List webhook endpoints'],
  ['DELETE', '/v1/webhooks/{id}', 'webhooks:write', 'Remove an endpoint'],
  ['POST', '/v1/webhooks/{id}/test', 'webhooks:write', 'Send a test event'],
];

const CREATE = `curl ${BASE}/payments \\
  -H "Authorization: Bearer sm_test_..." \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -d '{
    "to": { "platform": "tiktok", "handle": "maria.lopez" },
    "amount": "25.00",
    "currency": "USDC",
    "note": "Thanks for the clip"
  }'`;

const RESPONSE = `{
  "id": "pay_01HZX...",
  "object": "payment",
  "status": "pending_claim",
  "amount": "25.00",
  "fee": "0.25",
  "currency": "USDC",
  "to": { "platform": "tiktok", "handle": "maria.lopez" },
  "note": "Thanks for the clip",
  "claim_url": "https://www.okxmoney.ink/claim/3f9c...",
  "expires_at": "2027-01-08T12:00:00.000Z",
  "metadata": null,
  "created_at": "2026-12-09T12:00:00.000Z"
}`;

const VERIFY = `import crypto from 'node:crypto';
import express from 'express';

const app = express();

// Keep the raw body: the signature covers the exact bytes we sent.
app.post('/webhooks/okxmoney', express.raw({ type: 'application/json' }), (req, res) => {
  const header = req.header('Okxmoney-Signature') ?? '';          // "t=1733745600,v1=5f2b..."
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > ${WEBHOOK_TOLERANCE_SECONDS}) return res.status(400).send('stale');

  const expected = crypto
    .createHmac('sha256', process.env.OKXMONEY_WEBHOOK_SECRET)
    .update(\`\${t}.\${req.body}\`)
    .digest('hex');
  const ok = parts.v1 && expected.length === parts.v1.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
  if (!ok) return res.status(400).send('bad signature');

  const event = JSON.parse(req.body.toString('utf8'));  // { id, type, created_at, data }
  if (event.type === 'payment.claimed') { /* fulfil the order */ }
  res.sendStatus(200);  // reply 2xx within 10 seconds
});`;

const SDK = `npm install @okxmoney/sdk

import { Okxmoney } from '@okxmoney/sdk';

const okxmoney = new Okxmoney(process.env.OKXMONEY_API_KEY);

const payment = await okxmoney.payments.create({
  to: { platform: 'x', handle: 'jordanlee' },
  amount: '25.00',
  note: 'Thanks!',
  idempotencyKey: crypto.randomUUID(),
});
// payment.status: 'completed' | 'pending_claim'`;

const EMBED = `<script src="https://www.okxmoney.ink/embed.js"
  data-okxmoney-button data-to="x:jordanlee" data-amount="5"></script>`;

const ERRORS = `{ "error": { "code": "insufficient_funds", "message": "Not enough balance" } }`;

const SECTIONS = [
  ['auth', 'Authentication'], ['endpoints', 'Endpoints'], ['payments', 'Create a payment'], ['errors', 'Errors and limits'],
  ['webhooks', 'Webhooks'], ['sandbox', 'Sandbox'], ['sdk', 'JS SDK and button'], ['machine', 'OpenAPI and llms.txt'],
] as const;

function Code({ children }: { children: string }) {
  return <pre className="sm-code">{children}</pre>;
}

export default function DocsPage() {
  return (
    <PublicShell narrow={false}>
      <div className="grid gap-10 lg:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label="Docs sections" className="hidden lg:block">
          <ul className="sticky top-8 flex flex-col gap-1 text-sm">
            {SECTIONS.map(([id, label]) => <li key={id}><a href={`#${id}`} className="block rounded-lg px-2 py-1.5 text-[var(--muted)] hover:text-white">{label}</a></li>)}
          </ul>
        </nav>
        <article className="flex min-w-0 flex-col gap-12">
          <header>
            <p className="mono-label">Developers</p>
            <h1 className="mt-2 text-[40px] font-semibold tracking-tight">Okxmoney API</h1>
            <p className="mt-3 max-w-2xl text-[17px] text-[var(--muted)]">Send money to anyone by their social username, accept payments with a username instead of a card, and get signed webhooks when things happen. JSON over HTTPS.</p>
            <p className="mt-4 text-sm">Base URL <code className="mono rounded bg-[var(--surface-2)] px-2 py-1">{BASE}</code></p>
            <div className="mt-5 flex flex-wrap gap-2"><Link href="/app/developers" className="btn btn-primary">Get API keys<span className="arrow" aria-hidden>→</span></Link><a href={`${API_URL}/openapi.json`} className="btn btn-ghost">openapi.json</a></div>
          </header>

          <section id="auth" className="flex flex-col gap-3 scroll-mt-8">
            <h2 className="text-2xl font-semibold">Authentication</h2>
            <p className="text-[var(--muted)]">Send your key as a Bearer token. Keys start with <code className="mono">sm_test_</code> (sandbox) or <code className="mono">sm_live_</code>. We only store a hash, so we show each key once. Create and revoke keys in the app under Developers.</p>
            <Code>{`Authorization: Bearer sm_live_...`}</Code>
            <p className="text-[var(--muted)]">Scopes: {API_SCOPES.map((s, i) => <span key={s}><code className="mono">{s}</code>{i < API_SCOPES.length - 1 ? ', ' : '.'}</span>)}</p>
          </section>

          <section id="endpoints" className="flex flex-col gap-3 scroll-mt-8">
            <h2 className="text-2xl font-semibold">Endpoints</h2>
            <div className="card overflow-x-auto">
              <table className="sm-table">
                <thead><tr><th>Method</th><th>Path</th><th>Scope</th><th>What it does</th></tr></thead>
                <tbody>
                  {ENDPOINTS.map(([m, p, s, d]) => (
                    <tr key={m + p}><td className="mono text-[13px]">{m}</td><td className="mono text-[13px]">{p}</td><td className="mono text-[12px] text-[var(--muted)]">{s}</td><td className="text-[var(--muted)]">{d}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section id="payments" className="flex flex-col gap-3 scroll-mt-8">
            <h2 className="text-2xl font-semibold">Create a payment</h2>
            <p className="text-[var(--muted)]"><code className="mono">to.platform</code> is one of x, tiktok, instagram, facebook, telegram, youtube, github, whatsapp (phone in E.164) or okxmoney. Paid from your Okxmoney balance. If the person is on Okxmoney the status is <code className="mono">completed</code>. If not, it is <code className="mono">pending_claim</code> with a <code className="mono">claim_url</code>; unclaimed payments refund automatically after 30 days.</p>
            <Code>{CREATE}</Code>
            <p className="text-sm text-[var(--muted)]">Response</p>
            <Code>{RESPONSE}</Code>
            <p className="text-[var(--muted)]">Fees: free between Okxmoney users, 1% (min $0.10) to people not on Okxmoney yet, added on top. Replaying the same <code className="mono">Idempotency-Key</code> returns the original payment; reusing it with a different body returns <code className="mono">422</code>.</p>
          </section>

          <section id="errors" className="flex flex-col gap-3 scroll-mt-8">
            <h2 className="text-2xl font-semibold">Errors and limits</h2>
            <p className="text-[var(--muted)]">Errors always look like this, with a matching HTTP status:</p>
            <Code>{ERRORS}</Code>
            <p className="text-[var(--muted)]">Rate limit: {API_RATE_LIMIT_PER_MIN} requests per minute per key. Over the limit you get <code className="mono">429</code> with a <code className="mono">Retry-After</code> header.</p>
          </section>

          <section id="webhooks" className="flex flex-col gap-3 scroll-mt-8">
            <h2 className="text-2xl font-semibold">Webhooks</h2>
            <p className="text-[var(--muted)]">Events: {WEBHOOK_EVENTS.map((e, i) => <span key={e}><code className="mono">{e}</code>{i < WEBHOOK_EVENTS.length - 1 ? ', ' : '.'}</span>)} Payload: <code className="mono">{'{ id, type, created_at, data }'}</code>.</p>
            <p className="text-[var(--muted)]">Every request carries <code className="mono">Okxmoney-Signature: t=&lt;unix&gt;,v1=&lt;hmac&gt;</code>, where v1 is HMAC-SHA256 of <code className="mono">t.rawBody</code> using your endpoint secret. Reject anything older than {WEBHOOK_TOLERANCE_SECONDS / 60} minutes. Failed deliveries retry with exponential backoff for about a day; you can resend from the delivery log.</p>
            <Code>{VERIFY}</Code>
          </section>

          <section id="sandbox" className="flex flex-col gap-3 scroll-mt-8">
            <h2 className="text-2xl font-semibold">Sandbox</h2>
            <p className="text-[var(--muted)]"><code className="mono">sm_test_</code> keys work on a separate balance funded with $10,000 of fake money. Everything behaves like live: lookups, escrow, claim links and webhooks. Use &ldquo;Send test payment&rdquo; in the Developers screen to fire a sample event.</p>
          </section>

          <section id="sdk" className="flex flex-col gap-3 scroll-mt-8">
            <h2 className="text-2xl font-semibold">JS SDK and button</h2>
            <Code>{SDK}</Code>
            <p className="text-[var(--muted)]">Drop-in &ldquo;Tip with Okxmoney&rdquo; button. It opens the hosted pay page where the buyer types their username and approves in the app.</p>
            <Code>{EMBED}</Code>
          </section>

          <section id="machine" className="flex flex-col gap-3 scroll-mt-8">
            <h2 className="text-2xl font-semibold">OpenAPI and llms.txt</h2>
            <ul className="flex flex-col gap-2 text-[var(--muted)]">
              <li><a className="underline hover:text-white" href={`${API_URL}/openapi.json`}>{API_URL}/openapi.json</a>: the full spec, generated from our Zod schemas.</li>
              <li><a className="underline hover:text-white" href="/llms.txt">/llms.txt</a>: a plain-text summary for AI agents and tools.</li>
            </ul>
          </section>
        </article>
      </div>
    </PublicShell>
  );
}
