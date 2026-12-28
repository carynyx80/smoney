# Okxmoney: Social Money ($SMY)

**Pay anyone by their @.** Paste a username like `jordanlee`, Okxmoney finds every social profile with that name, you tap the right person, enter an amount and send. If they're not on Okxmoney yet, the money waits safely and they claim it by signing in with that same social account. If nobody claims it in 30 days, it comes back to you.

The unit of money is **USDC (1 USDC = 1 US dollar)**. People see dollars; crypto stays in the background.

> **Paper mode is on by default.** `PAPER_MODE=true` runs every flow with mocks: no keys, no real money. The app shows a "Paper mode: no real money" badge whenever it is on.

## 1. What's inside

| | Feature |
|---|---|
| 🔎 | **Magic lookup**: bare username, profile link (`x.com/…`, `tiktok.com/@…`, `instagram.com/…`, `t.me/…`, `youtube.com/@…`, `github.com/…`, `facebook.com/…`), phone / `wa.me` link, or `okxmoney.ink/@name`. Okxmoney users first, then public profiles from 7 platforms in parallel, each with a 1.8s timeout. |
| 💸 | **Send to anyone**: instant and free between Okxmoney users; about 1% to people not on Okxmoney yet (held for 30 days, then refunded automatically). Slide to send. |
| 📩 | **Claim links**: the recipient signs in with the matching social account (or a WhatsApp code for phone numbers) and the money lands in their balance. |
| ➕ | **Add money**: Apple Pay, Google Pay, card or bank transfer through licensed partners, plus crypto deposits on X Layer (home chain), Solana, Ethereum, Base, BNB Chain, Tron and Hyperliquid. USDT is converted to USDC automatically. |
| 🏦 | **Cash out** to local banks and mobile money in Nigeria, Ghana, Kenya, South Africa, the US, UK, Germany, France, Spain, Mexico, Brazil, India and the Philippines, with a locked quote and a countdown. |
| 💳 | **Virtual Mastercard**: show details for 60 seconds, freeze, limits, Apple Pay / Google Pay, live transactions, in-app 3-D Secure codes. ID check only at this step. |
| 🧾 | **Requests and split bills**, **payment links**, **Tip me** bio links, **Pay with Okxmoney** checkout (button + QR + in-app approval). |
| 🧑‍💻 | **Developer API + JS SDK**: payments, lookup, links, checkouts, balance, signed webhooks, sandbox keys with fake money. |
| 🔥 | **$SMY** (launching on X Layer, date to be announced): 10% of fees buy back and burn $SMY; 90% go to the treasury (airdrops, marketing, operations). Public burn tracker at `/burn`. Staking tiers cut fees. The app works fully without the token. |
| 🛡️ | **Admin**: ledger and reconciliation, escrows, provider health with on/off switches, deposits and recovery tickets, cash-outs, KYC, risk flags, users, audit log. |

### Chains: X Layer is home
- **X Layer is Okxmoney's mainnet home chain** (OKX's EVM L2, chain id 196, gas paid in OKB): the company wallet, settlement, the $SMY ERC-20 token, buy-back and burn, and airdrop payouts in USDC (`SMONEY_TOKEN_CHAIN=xlayer`).
- Solana, Ethereum, Base, BNB Chain, Tron and Hyperliquid (HyperEVM) are supported deposit networks. See DECISIONS.md.
- Both run through the same `ChainWatcher` / `BuybackProvider` interfaces, so changing venue is a config change. The network list lives in one file: `packages/shared/src/chains.ts`.

### Repo layout
```
apps/web          Next.js 15 (marketing site, app, admin, docs)         → Vercel
apps/api          Fastify API + WebSockets                               → Railway service "api"
apps/worker       BullMQ jobs (refunds, deposits, sweeps, payouts, webhooks, buy-back, reconciliation) → Railway service "worker"
packages/shared   Zod schemas, fee math (fees.ts), chains, platforms, constants
packages/providers Every external dependency behind an interface: mock + real/sandbox adapters
packages/sdk      @smoney/sdk (JS client + webhook verification)
packages/db       Prisma client;  prisma/ = schema, migrations, seed
```

## 2. Local setup (paper mode, under 10 commands)

Needs Node 20+ and Docker. The repo pins `pnpm@9.15.4` (`packageManager` in `package.json`); `corepack enable` makes `pnpm` resolve to exactly that version.

```bash
corepack enable                               # 1. use the pinned pnpm 9.15.4
pnpm install                                  # 2. install (also runs prisma generate)
cp .env.example .env                          # 3. env (PAPER_MODE=true, no keys needed)
docker compose up -d                          # 4. Postgres 16 + Redis 7
pnpm db:migrate                               # 5. create the schema
pnpm db:seed                                  # 6. demo users, balances, escrows, card, burns…
pnpm dev                                      # 7. web :3000, api :4000 and worker together
```

No corepack? Replace `pnpm` with `npx -y pnpm@9.15.4` (the root scripts call `pnpm` internally, so a different global pnpm major can misbehave; corepack avoids that).

Open http://localhost:3000, press **Enter App**, then **Use demo login** (signs in as `@jordanlee`). Try sending to `maria` (two different people on X and Instagram), cash out, simulate a deposit or a card purchase. Handles ending in `.fail` or `.slow` exercise the lookup's error and timeout paths.

Run things separately if you prefer: `pnpm --filter @smoney/api dev`, `pnpm --filter @smoney/worker dev`, `pnpm --filter @smoney/web dev`.

Tests and checks:
```bash
pnpm test                        # Vitest (ledger, escrow, lookup, fees, webhooks, providers, SDK…)
pnpm typecheck
node scripts/secret-scan.mjs     # also wired as a pre-commit hook, see below
```

Pre-commit secret scan (no husky): `ln -sf ../../scripts/pre-commit.sh .git/hooks/pre-commit`. CI also runs gitleaks.

## 3. Deploy the web app to Vercel (`apps/web`)

1. **New Project** → import the repo.
2. **Root Directory:** `apps/web`. Enable "Include files outside the root directory" (default on), because the app imports `packages/shared`.
3. **Framework preset:** Next.js. `apps/web/vercel.json` already sets:
   - Install command: `cd ../.. && npx -y pnpm@9.15.4 install --frozen-lockfile --filter "@smoney/web..."`
   - Build command: `next build` (output `.next`, default)
4. **Environment variables** (Production and Preview):

   | Name | Example | Notes |
   |---|---|---|
   | `NEXT_PUBLIC_API_URL` | `https://api.okxmoney.ink` | Railway API public URL. Used for the `/sm-api/*` proxy and WebSockets. |
   | `NEXT_PUBLIC_WEB_URL` | `https://www.okxmoney.ink` | Canonical web origin (claim/share links). |
   | `NEXT_PUBLIC_PAPER_MODE` | `true` | Shows the paper-mode badge and demo login. Must match the API's `PAPER_MODE`. |
   | `NEXT_PUBLIC_SMONEY_TOKEN_ADDRESS` | *(empty)* | Empty shows "Not live yet" on token pages. |

5. **Preview vs production:** every PR gets a preview URL. Point previews at a staging API (set `NEXT_PUBLIC_API_URL` for the Preview environment only) and add the preview domain pattern to the staging API's `CORS_ORIGINS`. Production uses the production API.
6. **Custom domain:** Project → Settings → Domains → add `okxmoney.ink` (and `www` redirect). Then set the API's `WEB_URL=https://www.okxmoney.ink` and `OAUTH_REDIRECT_BASE=https://www.okxmoney.ink/sm-api`.

The browser talks to the API through the same-origin rewrite `/sm-api/* → NEXT_PUBLIC_API_URL/*`, so session cookies are first-party. WebSockets connect straight to the API.

## 4. Deploy the API and worker to Railway

1. **Create a project** → "Deploy from GitHub repo" (or empty project, then add the repo).
2. **Add plugins:** `+ New → Database → PostgreSQL` and `+ New → Database → Redis`.
3. **Service `api`:** `+ New → GitHub Repo` (this repo). Settings:
   - Root directory: `/` (repo root; the Dockerfile builds the workspace).
   - **Config-as-code path:** `/railway.api.json` (builder `DOCKERFILE`, `Dockerfile.api`, health check `/health`, restart on failure).
   - Start command is in the Dockerfile: it runs `prisma migrate deploy` on every release, optionally seeds (`SEED_ON_START=true`), then starts the API with `node --import tsx`. (You can move migrations to Railway's *Pre-deploy command* `pnpm --filter @smoney/db migrate:deploy` if you prefer.)
4. **Service `worker`:** another service from the same repo, config path `/railway.worker.json` (`Dockerfile.worker`, restart always, no public domain).
5. **Variables** (Service → Variables). Use reference variables so the URLs follow the plugins:
   ```
   DATABASE_URL=${{Postgres.DATABASE_URL}}
   REDIS_URL=${{Redis.REDIS_URL}}
   NODE_ENV=production
   PAPER_MODE=true
   WEB_URL=https://www.okxmoney.ink
   API_URL=https://www.okxmoney.ink/sm-api
   CORS_ORIGINS=https://www.okxmoney.ink
   OAUTH_REDIRECT_BASE=https://www.okxmoney.ink/sm-api
   SESSION_SECRET=<openssl rand -hex 32>
   APP_ENCRYPTION_KEY=<openssl rand -hex 32>
   PHONE_HASH_PEPPER=<openssl rand -hex 16>
   SEED_ON_START=true            # demo deploy only
   ```
   Put the shared ones in **Shared Variables** and reference them from both services (`${{shared.SESSION_SECRET}}`); the worker needs the same `DATABASE_URL`, `REDIS_URL`, `APP_ENCRYPTION_KEY`, `PAPER_MODE` and provider keys as the API. Do not set `PORT`; Railway injects it and the API listens on it.
6. **Health check:** already `/health` in `railway.api.json` (`/ready` also checks the database).
7. **Public domain:** `api` → Settings → Networking → *Generate Domain* or add a custom domain `api.okxmoney.ink` (CNAME). Put that URL into Vercel's `NEXT_PUBLIC_API_URL`.
8. **CORS and web URL:** `WEB_URL` and `CORS_ORIGINS` must contain the exact Vercel origin(s), otherwise browsers block requests.
9. **WebSockets:** nothing to turn on. Railway proxies `Upgrade` requests over the same public domain; the app connects to `wss://<api-domain>/v1/ws`. Keep `numReplicas: 1` or add Redis pub/sub before scaling out.

## 5. Provider adapter guide

Every external dependency is an interface in `packages/providers/src/types.ts`, built by `createProviders(env)` in `packages/providers/src/index.ts`. Each has a deterministic **mock** (the template to copy) and real/sandbox adapters that throw a clear `… is not configured: set X` error until their keys exist.

| Kind | Interface | Mock (template) | Real / sandbox adapters | Selected by |
|---|---|---|---|---|
| Profile resolver | `ProfileResolver` | `resolvers/mock.ts` | `resolvers/real.ts`: X API v2, YouTube Data API, GitHub REST; TikTok/Instagram/Telegram/Facebook disabled (return `null`) because terms don't allow public lookups | paper → mock |
| Social login | `OAuthProvider` | `oauth/mock.ts` | `oauth/real.ts`: X (PKCE), Instagram, TikTok, Facebook, Telegram Login, YouTube (Google), GitHub | paper → mock |
| On-ramp | `OnRampProvider` | `onramp/mock.ts` | `stripe.ts`, `coinbase.ts`, `moonpay.ts`, `transak.ts` | `ONRAMP_PROVIDER` |
| Cash-out | `OffRampProvider` | `offramp/mock.ts` (+ `data.ts`) | `yellowcard.ts` (Africa), `bridge.ts` (US/EU/UK/MX) | `OFFRAMP_PROVIDER` |
| Chain watcher | `ChainWatcher` | `chains/mock.ts` (`injectDeposit`) | `chains/evm.ts` (eth_getLogs, shared by X Layer, Ethereum, Base, BNB, Hyperliquid), `solana.ts`, `tron.ts` | paper → mock |
| Deposit addresses | `DepositAddressProvider` | `chains/addresses.ts` (sha256) | `HdDepositAddressProvider` (BIP-44 paths documented; HD seed / KMS) | paper → mock |
| Swap / gas | `SwapProvider`, `GasStation` | `chains/mock.ts` | — | — |
| KYC | `KycProvider` | `kyc/index.ts` `MockKyc` | `SumsubKyc`, `PersonaKyc` | `KYC_PROVIDER` |
| Card (Mastercard only) | `CardIssuer` | `card/index.ts` `MockCardIssuer` | `StablecoinCardIssuer` | `CARD_ISSUER` |
| OTP / email / push / social | `OtpSender`, … | `notify/index.ts` | `TwilioOtpSender` | `OTP_PROVIDER` |
| Buy-back / token | `BuybackProvider`, `TokenGateway` | `token/index.ts` `MockBuyback`, `MockTokenGateway` | `XLayerBuyback` (manual for now), `XLayerTokenGateway`, `SolanaTokenGateway` | paper → mock; token needs `SMONEY_TOKEN_ADDRESS` |

**Add or swap a provider**
1. Copy the mock next to it (e.g. `onramp/mock.ts` → `onramp/acme.ts`), implement the interface, read keys with `requireEnv(env, 'Acme', ['ACME_API_KEY'])`, verify webhook signatures in `handleWebhook`.
2. Give it a unique `name` (shown in Admin → Provider health) and `mode: 'sandbox' | 'live'`.
3. Register it in `index.ts` (`ONRAMP_FACTORIES` / `OFFRAMP_FACTORIES`, or the `create*` helper for single providers) and add its env names to `.env.example`.
4. Routers (`OnRampRouter.pick(country, method)`, `OffRampRouter.pick(country)`) put the provider named in env first, then every other adapter whose key is set as a fallback. Health (latency, error rate, last success) is tracked automatically; after 3 straight failures a provider is tried last; Admin can disable any provider (`providers.setDisabled(name, true)`).
5. Chains: add an entry to `packages/shared/src/chains.ts`; EVM chains reuse `EvmChainWatcher` (set `RPC_<NETWORK>` and `TOKEN_ADDRESS_<NETWORK>_<TOKEN>` if the token isn't in `KNOWN_TOKENS`).
6. Add a test in `packages/providers/src/*.test.ts`.

## 6. From paper mode to real keys, one provider at a time

`PAPER_MODE=true` forces every adapter to its mock regardless of other settings. To go live gradually:

1. Set `PAPER_MODE=false` on a **staging** API + worker with real `SESSION_SECRET`, `APP_ENCRYPTION_KEY`, `PHONE_HASH_PEPPER`. Leave every `*_PROVIDER=mock`; those keep using mocks.
2. **Social login:** create apps on X, Instagram, TikTok, Facebook (and optionally Telegram, Google/YouTube, GitHub); set callback `https://<web>/sm-api/v1/auth/<platform>/callback`; fill `X_CLIENT_ID`/`X_CLIENT_SECRET` etc.
3. **Lookup:** `X_BEARER_TOKEN`, `YOUTUBE_API_KEY`, optional `GITHUB_TOKEN`. Platforms without an allowed API return no public matches (users are still found once they join).
4. **On-ramp:** set `STRIPE_SECRET_KEY` (start with `sk_test_…`) + `STRIPE_WEBHOOK_SECRET` + `COMPANY_WALLET_BASE`, then `ONRAMP_PROVIDER=stripe`. Point the provider's webhook at `https://<api>/v1/onramp/webhook/stripe`. Adding MoonPay/Transak/Coinbase keys makes them automatic fallbacks.
5. **Cash-out:** `YELLOWCARD_API_KEY` + `YELLOWCARD_SECRET` (`OFFRAMP_PROVIDER=yellowcard`) and/or `BRIDGE_API_KEY` + `BRIDGE_CUSTOMER_ID` + `BRIDGE_WEBHOOK_SECRET`.
6. **KYC → card:** `KYC_PROVIDER=sumsub` (`SUMSUB_APP_TOKEN`, `SUMSUB_SECRET_KEY`) or `persona` (`PERSONA_API_KEY`, `PERSONA_TEMPLATE_ID`, `PERSONA_WEBHOOK_SECRET`); then `CARD_ISSUER=stablecard` with `CARD_ISSUER_API_URL`, `CARD_ISSUER_API_KEY`, `CARD_ISSUER_WEBHOOK_SECRET`.
7. **WhatsApp codes:** `OTP_PROVIDER=twilio` with `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` (`whatsapp:+…` for WhatsApp).
8. **X Layer (home chain):** set `RPC_XLAYER` and `COMPANY_WALLET_XLAYER`, add `xlayer` to `LIVE_NETWORKS` if you use it, and keep OKB (gas) plus USDC in the hot wallet. Native USDC and USDT0 contracts are built in. The public RPC reads logs in windows of 100 blocks; raise `LOG_RANGE_XLAYER` with a paid RPC.
   **Other chains:** set `RPC_<NETWORK>` URLs, `COMPANY_WALLET_<NETWORK>` addresses and `HD_MASTER_SEED` or (better) `KMS_KEY_REF`. Deposit-address derivation and sweep signing need a key library/KMS adapter wired into `HdDepositAddressProvider` and the watchers' `sweep()`; until then those calls throw instead of guessing.
9. **Token:** set `SMONEY_TOKEN_ADDRESS` (the $SMY ERC-20) and `RPC_XLAYER` to read supply on X Layer, and announce the date in `TOKEN_LAUNCH` (`packages/shared/src/constants.ts`). Automatic buy-back needs a DEX pool and router for $SMY that do not exist yet; until then buy back and burn from the treasury wallet by hand.

Check Admin → Provider health after each step. Every switch can be rolled back by setting the provider back to `mock`.

## 7. API, webhooks and sandbox

- Base URL: `https://www.okxmoney.ink/sm-api/v1`. OpenAPI: `https://www.okxmoney.ink/sm-api/openapi.json`. Human docs: `https://www.okxmoney.ink/docs`. For LLMs: `https://www.okxmoney.ink/llms.txt`.
- Auth: `Authorization: Bearer sm_live_…` or `sm_test_…`. Scopes: `read`, `payments:write`, `links:write`, `webhooks:write`. 120 requests/minute per key (`429` + `Retry-After`).
- Money-moving POSTs need an `Idempotency-Key` header. Replays return the original response; the same key with a different body returns `422`.
- Errors: `{ "error": { "code": "insufficient_funds", "message": "…" } }`.
- JS SDK: [`packages/sdk`](packages/sdk/README.md).

```js
import { Smoney } from '@smoney/sdk';
const smoney = new Smoney(process.env.SMONEY_API_KEY);
const payment = await smoney.payments.create({
  to: { platform: 'tiktok', handle: 'maria.lopez' },
  amount: '25.00',
  note: 'Thanks for the clip',
  idempotencyKey: crypto.randomUUID(),
});
// payment.status: 'completed' | 'pending_claim'
```

**Webhook signature verification (Node, no SDK).** Header `Smoney-Signature: t=<unix>,v1=<hex>`, where `v1 = HMAC-SHA256(endpointSecret, t + "." + rawBody)`. Reject anything older than 5 minutes.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';

function verifySmoney(secret, header, rawBody, toleranceSec = 300) {
  const parts = Object.fromEntries((header ?? '').split(',').map((p) => p.split('=')));
  const t = Number(parts.t);
  if (!t || !parts.v1 || Math.abs(Date.now() / 1000 - t) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return expected.length === parts.v1.length && timingSafeEqual(Buffer.from(expected), Buffer.from(parts.v1));
}

const app = express();
app.post('/smoney/webhook', express.raw({ type: 'application/json' }), (req, res) => {
  if (!verifySmoney(process.env.SMONEY_WEBHOOK_SECRET, req.get('Smoney-Signature'), req.body.toString('utf8'))) return res.sendStatus(400);
  const event = JSON.parse(req.body); // { id, type, created_at, data }
  // payment.created | payment.claimed | payment.refunded | checkout.paid | deposit.credited | cashout.updated | card.transaction
  res.sendStatus(200); // reply 2xx within 10s; failures retry with backoff for ~1 day
});
```

With the SDK: `Smoney.webhooks.verify(secret, header, rawBody)` or `Smoney.webhooks.constructEvent(...)`.

**Sandbox:** create an `sm_test_` key in the app (Developers). Sandbox keys use a separate ledger auto-funded with $10,000 of fake money. "Send test payment" on the Developers screen and `POST /v1/webhooks/:id/test` fire signed events at your endpoint; the delivery log has a **Resend** button.

## 8. Compliance

Okxmoney is software, not a bank. Holding customer funds, converting currencies, paying out to bank accounts and issuing cards are regulated activities. **Cash-out and the card must run through licensed partners**: a licensed on-ramp and off-ramp provider, and a card issuer on the Mastercard network that is responsible for KYC and AML on its side. Okxmoney performs **KYC at the card step** (and when a limit rule requires it for larger amounts or cash-outs) through the KYC provider. A sanctions and country block list (config: `BLOCKED_COUNTRIES`) is enforced at sign-up, lookup, send, cash-out and card issuance.

In-app disclosure: *"Cash-out and cards are provided by licensed partners and may need ID verification."* Okxmoney makes no claim of being a bank.

**Production use needs legal review and the relevant licences or partner agreements in each country served.** Paper mode moves no real money.
