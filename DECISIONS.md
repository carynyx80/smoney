# DECISIONS

Choices made where the brief was unclear. Each is the simplest sensible option.

## Chains: Solana is home (December 2026)
- Smoney moved its home chain from Elysium to **Solana** before mainnet. Reason: Solana is where stablecoins move. It carries
  roughly a third of all adjusted stablecoin transfer volume in 2026, with sub-cent fees and sub-second finality.
- **Solana is Smoney's mainnet home chain.** The company wallet, settlement, the $SMY SPL token, the buy-back and burn, and
  airdrop prize payouts (USDC) live on Solana (`SMONEY_TOKEN_CHAIN=solana`). It is listed first and marked "Home".
- Burns use the SPL Token `Burn` instruction, so burned $SMY leaves the supply (`getTokenSupply` reads it directly).
- Ethereum, Base, BNB Chain, Tron and Hyperliquid (HyperEVM) stay as deposit networks. Elysium was removed.
- Not automated yet: live Solana signing (deposit sweeps, withdrawals, the Jupiter buy-back). `SolanaBuyback` refuses with a
  clear error; run buy-backs from the treasury wallet by hand until a Solana signer is added. Reads (token supply, USDC
  balance of the airdrop fund) work over plain JSON-RPC.
- Prize wallets are Solana wallets (ed25519 `signMessage`, verified with node:crypto). EVM wallets can still be linked for
  direct deposits but do not count for the airdrop.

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
- Baseline migration `prisma/migrations/0_init` is committed; deploys run `prisma migrate deploy`. Add new migrations with `pnpm db:migrate`.

## Lockfile
- `pnpm-lock.yaml` is committed and every install uses `--frozen-lockfile`.
