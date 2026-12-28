# @okxmoney/sdk

Official JavaScript/TypeScript client for the [Okxmoney](https://www.okxmoney.ink) API: pay anyone by their social username.

- Zero dependencies, Node 18+ (global `fetch`), full TypeScript types.
- Base URL `https://www.okxmoney.ink/sm-api/v1` (override with `baseUrl`).
- `sm_test_...` keys use the sandbox (fake money). `sm_live_...` keys move real balance.

```bash
npm install @okxmoney/sdk
```

## Send a payment

```js
import { Okxmoney } from '@okxmoney/sdk';

const okxmoney = new Okxmoney(process.env.OKXMONEY_API_KEY);

const payment = await okxmoney.payments.create({
  to: { platform: 'tiktok', handle: 'maria.lopez' },
  amount: '25.00',
  note: 'Thanks for the clip',
  idempotencyKey: crypto.randomUUID(), // sent as the Idempotency-Key header; replays return the same payment
});

payment.status;    // 'completed' (recipient is on Okxmoney) | 'pending_claim' (they get a claim link)
payment.claim_url; // share this if the recipient is not on Okxmoney yet
```

If you omit `idempotencyKey` the SDK generates one per call. Pass your own to make retries safe.

## All methods

| Call | HTTP |
|---|---|
| `payments.create(params)` | `POST /payments` (Idempotency-Key) |
| `payments.get(id)` | `GET /payments/:id` |
| `payments.list({ cursor, limit })` | `GET /payments` |
| `payments.cancel(id)` | `POST /payments/:id/cancel` (refunds an unclaimed payment) |
| `lookup(query)` | `POST /lookup`: username, profile URL, phone or `okxmoney.ink/@name` |
| `paymentLinks.create({ type: 'FIXED'|'OPEN'|'TIP', amount?, suggestedAmounts? })` | `POST /payment-links` |
| `paymentLinks.list()` / `paymentLinks.delete(id)` | `GET` / `DELETE /payment-links` |
| `checkouts.create({ amount, description, successUrl, cancelUrl })` / `checkouts.get(id)` | `POST` / `GET /checkouts` |
| `balance()` | `GET /balance` |
| `webhooks.create({ url, events })` / `list()` / `delete(id)` / `test(id)` | `/webhooks` |

## Errors

Every non-2xx response throws `OkxmoneyError` with `status`, `code` and `message` (from the API's `{ "error": { "code", "message" } }`). On `429` the `retryAfter` field holds the seconds to wait.

```js
import { OkxmoneyError } from '@okxmoney/sdk';
try {
  await okxmoney.payments.create({ to: { platform: 'x', handle: 'jordanlee' }, amount: '5.00' });
} catch (e) {
  if (e instanceof OkxmoneyError && e.code === 'insufficient_funds') { /* top up */ }
}
```

## Verify webhooks

Okxmoney signs every webhook with `Okxmoney-Signature: t=<unix>,v1=<hex>` where `v1 = HMAC-SHA256(endpointSecret, t + "." + rawBody)`. Reject anything older than 5 minutes (the default tolerance).

```js
import express from 'express';
import { Okxmoney } from '@okxmoney/sdk';

const app = express();
app.post('/okxmoney/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  try {
    const event = Okxmoney.webhooks.constructEvent(process.env.OKXMONEY_WEBHOOK_SECRET, req.get('Okxmoney-Signature'), req.body);
    if (event.type === 'payment.claimed') { /* fulfil */ }
    res.sendStatus(200);
  } catch {
    res.sendStatus(400);
  }
});
```

`Okxmoney.webhooks.verify(secret, header, rawBody, toleranceSec = 300)` returns `true` or throws `OkxmoneySignatureError`. It uses a constant-time compare. Always pass the raw body bytes, not re-serialised JSON.

Events: `payment.created`, `payment.claimed`, `payment.refunded`, `checkout.paid`, `deposit.credited`, `cashout.updated`, `card.transaction`.

## Sandbox

Create an `sm_test_` key in the app under Developers. Sandbox keys act on a separate ledger auto-funded with $10,000 of fake money, so you can create payments, links, checkouts and webhooks without risk. Use `webhooks.test(id)` to fire a signed test event at your endpoint.

## License

MIT
