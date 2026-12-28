# DECISIONS

Choices made where the brief was unclear. Each is the simplest sensible option.

## $OMY is live (28 December 2026)
- Official contract: `0x03796087Fad40A22C25B3000e2284A90eBa1f204`, kept in `TOKEN_LAUNCH`. The site calls it **$Okxmoney**, matching the contract's name and symbol. It was called $OMY in earlier notes.
- Paper-mode burns are simulated, so they are never shown publicly while the app runs on test money, and the offline fallback shows zeros.
  Before going live with real money, delete the paper-mode `BurnRecord` rows, or they will appear as real burns.

## X Layer only (end of December 2026)
- Owner decision: Okxmoney supports **X Layer and nothing else** for deposits, withdrawals and linked wallets (0x). This replaces the
  "Solana stays" and "other networks unchanged" points in the section below. The Solana and Tron adapters, the Solana token gateway and
  the settings `LIVE_NETWORKS`, `OKXMONEY_TOKEN_CHAIN` and `AIRDROP_FUND_NETWORK` are gone; leftover variables for other networks are ignored.
- Requests naming another network get a `400`. Recovery tickets still take any network name: that is how someone reports a wrong-network transfer.
- **Old rows are not changed.** `recordedNetwork` in `chains.ts` keeps the names and explorer links of retired networks for display only.
  Old Solana wallets stay listed, can be unlinked, and do nothing.
- **Pending withdrawals on a retired network:** never signed = refunded in full (fee included) by the worker. Already signed = it may have
  landed, so it is never refunded or resent automatically; it shows as an alert in Admin and is settled in Admin > Cash-outs.
- **Pending deposits on a retired network** are credited only if enough confirmations were already recorded; the rest raise an Admin alert.
- Card/bank on-ramp partners and Bridge still settle to the company treasury on Base (`COMPANY_WALLET_BASE`), because their adapters are
  written for it. This is off unless a partner key is set.

## Chains: X Layer is home (end of December 2026)
- Smoney moved its home chain from Solana to **X Layer** (OKX's EVM L2, chain id 196, gas in OKB). The company wallet, settlement,
  the $SMY ERC-20, the buy-back and burn, and airdrop prize payouts (USDC) live there (`SMONEY_TOKEN_CHAIN=xlayer`).
- X Layer reuses the EVM adapter, so per-user deposit addresses, sweeps and withdrawals work with the existing EVM keys.
- Stablecoins: Circle's **native USDC** and **USDT0**. The bridged USDC.e and the legacy bridged USDC are not credited.
- **Solana stays as a normal deposit and withdrawal network**, so linked wallets, late deposits and pending withdrawals keep
  working. To switch it off, unset `RPC_SOLANA` once nothing is pending. Ethereum, Base, BNB Chain, Tron and Hyperliquid are unchanged.
- Burns send $SMY to `BURN_ADDRESS` (0x…dEaD); circulating supply is totalSupply minus that balance.
- `SMONEY_TOKEN_CHAIN=solana` still reads a Solana mint, in case one is live. A token cannot be moved between chains by config.
- Not automated: the live buy-back (`XLayerBuyback` refuses with a clear error) until $SMY has a DEX pool.
- Prize wallets are 0x wallets (`personal_sign`). Solana wallets can still be linked for deposits but do not count for the
  airdrop, so testers who linked only a Solana wallet must link a 0x wallet to be eligible again.
- The launch date is unset (`TOKEN_LAUNCH.at = null`): the site never says "live" on X Layer before a date is announced.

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
