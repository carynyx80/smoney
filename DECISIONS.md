# DECISIONS

Choices made where the brief was unclear. Each is the simplest sensible option.

## Chains: Elysium mainnet + Hyperliquid
- The owner asked for "Hyperliquid on Elysium, mainnet on Elysium". Interpretation:
  - **Elysium (chainId 99901) is Smoney's mainnet home chain.** The company wallet, settlement, and the $SMONEY token contract live on Elysium (`SMONEY_TOKEN_CHAIN=elysium`). It is listed first and marked "Home" in the deposit picker.
  - **Hyperliquid (HyperEVM, chainId 999)** is added as a supported deposit network (USDC, USDT) and is the venue for the $SMONEY **buy-back** (`HyperliquidBuyback` adapter buys on Hyperliquid spot; burn happens on Elysium to the dead address).
  - Both run through the same `ChainWatcher` / `BuybackProvider` interfaces, so swapping venues is a config change.
- Elysium explorer URL is a placeholder (`explorer.elysiumchain.tech`); change it in `packages/shared/src/chains.ts`.

## Runtime
- API and worker run TypeScript directly with `tsx` in production (no separate compile step). Simpler monorepo, same code paths in dev and prod.
- Workspace packages export TS source (`main: src/index.ts`); Next.js uses `transpilePackages`.
- The web app calls the API through a same-origin Next.js rewrite (`/sm-api/* -> API`), so session cookies are first-party on Vercel even though the API lives on Railway. WebSockets connect straight to the API with a short-lived token.
- Auth: httpOnly cookies (access 15 min, rotating refresh 30 days) plus an access token in the JSON body for the WebSocket handshake.

## Money
- Integer micro-USDC (`BigInt`) everywhere. Fee math lives only in `packages/shared/src/fees.ts`.
- Send fee is added on top (sender pays amount + fee; recipient gets the amount). Cash-out fee is deducted from the amount.
- Sandbox API keys act on a separate ledger (`LedgerMode.SANDBOX`) with fake money auto-funded at $10,000.

## Paper mode
- `PAPER_MODE=true` is the default and is what the public demo deploy runs. All adapters use mocks.

## Migrations
- `pnpm db:deploy` runs `prisma migrate deploy` when `prisma/migrations/` exists, otherwise `prisma db push` (first boot of the demo). Generate the baseline with `pnpm --filter @smoney/db exec prisma migrate dev --name init` against a local DB and commit it before going live.

## Lockfile
- Installs use `--no-frozen-lockfile` until `pnpm-lock.yaml` is committed; switch back to `--frozen-lockfile` once it is.
