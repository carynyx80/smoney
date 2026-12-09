/**
 * Demo seed (paper mode). Idempotent: does nothing if @jordanlee already exists.
 *   tsx prisma/seed.ts            # seed (skips if already seeded)
 *   tsx prisma/seed.ts --if-empty # same, explicit
 * All balances are created through the double-entry ledger helpers, so the books balance.
 * Uses relative imports so it runs from any workspace package (prisma's `seed` runs in packages/db).
 */
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { prisma, type LedgerMode, type Platform, type Prisma } from '../packages/db/src/index';
import { CLAIM_TTL_DAYS, computeFee, quoteCashOut, splitFee, toMicro, usdtToUsdc, type NetworkId } from '../packages/shared/src/index';
// Relative import (the seed lives outside any workspace package, so bare '@smoney/*' specifiers do not resolve here).
import { mockPlatformUserId } from '../packages/providers/src/index';
import { advisoryLock, collectFee, creditUserFrom, getOrCreateAccount, postTransaction, transfer, userAccount, type Tx } from '../apps/api/src/services/ledger';
import { encrypt, randomToken, sha256 } from '../apps/api/src/lib/crypto';

if (['false', '0', 'no', 'off'].includes((process.env.PAPER_MODE ?? 'true').trim().toLowerCase())) {
  console.error('[seed] refusing to seed demo data with PAPER_MODE=false');
  process.exit(0);
}

const DAY = 86_400_000;
const ago = (days: number, hours = 0) => new Date(Date.now() - days * DAY - hours * 3_600_000);
const avatar = (platform: string, handle: string) => `https://api.dicebear.com/9.x/glass/svg?seed=${encodeURIComponent(`${platform}-${handle}`)}`;
const hex = (s: string, n: number) => createHash('sha256').update(s).digest('hex').slice(0, n);

interface SeedIdentity { platform: Platform; handle: string; followers?: number; verified?: boolean }
interface SeedUser { handle: string; displayName: string; country: string; identities: SeedIdentity[]; role?: 'ADMIN' | 'USER'; kyc?: 'NONE' | 'BASIC' | 'FULL'; tier?: string }

const USERS: SeedUser[] = [
  { handle: 'jordanlee', displayName: 'Jordan Lee', country: 'US', kyc: 'FULL', tier: 'SILVER', identities: [{ platform: 'x', handle: 'jordanlee', followers: 12400 }, { platform: 'tiktok', handle: 'jordanlee', followers: 3100 }, { platform: 'instagram', handle: 'jordanlee', followers: 870 }] },
  // Two different people who share the handle "maria" on different platforms (never merged).
  { handle: 'maria', displayName: 'Maria Santos', country: 'BR', identities: [{ platform: 'x', handle: 'maria', followers: 2300 }] },
  { handle: 'maria_instagram', displayName: 'Maria K.', country: 'GB', identities: [{ platform: 'instagram', handle: 'maria', followers: 48100 }] },
  { handle: 'maria.lopez', displayName: 'Maria Lopez', country: 'MX', identities: [{ platform: 'tiktok', handle: 'maria.lopez', followers: 91200 }] },
  { handle: 'tunde', displayName: 'Tunde Bakare', country: 'NG', identities: [{ platform: 'x', handle: 'tunde', followers: 5400 }, { platform: 'telegram', handle: 'tunde_b' }] },
  { handle: 'ada', displayName: 'Ada Obi', country: 'NG', tier: 'BRONZE', identities: [{ platform: 'github', handle: 'ada', followers: 640 }, { platform: 'x', handle: 'ada_codes', followers: 1200 }] },
  { handle: 'kofi', displayName: 'Kofi Mensah', country: 'GH', identities: [{ platform: 'telegram', handle: 'kofi_m' }] },
  { handle: 'lena', displayName: 'Lena Fischer', country: 'DE', identities: [{ platform: 'youtube', handle: 'lenamakes', followers: 22000 }] },
  { handle: 'devon', displayName: 'Devon Park', country: 'US', identities: [{ platform: 'facebook', handle: 'devon.park' }] },
  { handle: 'admin', displayName: 'Smoney Admin', country: 'US', role: 'ADMIN', kyc: 'FULL', identities: [{ platform: 'x', handle: 'smoney_admin' }] },
];

function fakeAddress(network: NetworkId, seed: string): string {
  if (network === 'solana') return hex(`sol-${seed}`, 44).replace(/[0lIO]/g, 'a');
  if (network === 'tron') return `T${hex(`tron-${seed}`, 33)}`;
  return `0x${hex(`${network}-${seed}`, 40)}`;
}

async function createSeedUser(tx: Tx, u: SeedUser) {
  const user = await tx.user.create({
    data: {
      primaryHandle: u.handle,
      displayName: u.displayName,
      avatarUrl: avatar(u.identities[0]!.platform, u.identities[0]!.handle),
      country: u.country,
      role: u.role ?? 'USER',
      kycLevel: u.kyc ?? 'NONE',
      tier: u.tier ?? 'FREE',
      identities: {
        create: u.identities.map((i, idx) => ({
          platform: i.platform,
          platformUserId: mockPlatformUserId(i.platform, i.handle),
          handle: i.handle,
          handleNormalised: i.handle.toLowerCase(),
          displayName: u.displayName,
          avatarUrl: avatar(i.platform, i.handle),
          followerCount: i.followers ?? null,
          verified: Boolean(i.verified),
          isPrimary: idx === 0,
        })),
      },
    },
  });
  await userAccount(tx, user.id);
  return user;
}

/** Hold an escrow exactly like the API does (debit sender → ESCROW, fee split). Returns ids + plaintext token. */
async function holdEscrow(tx: Tx, p: { senderId: string; platform: Platform; handle: string; amount: bigint; createdAt: Date; mode?: LedgerMode; note?: string }) {
  const mode = p.mode ?? 'LIVE';
  const fee = computeFee(p.amount, 'ESCROW');
  const token = randomToken(32);
  const escrow = await tx.escrow.create({
    data: { senderId: p.senderId, platform: p.platform, handleNormalised: p.handle, amount: p.amount, feeAmount: fee, claimTokenHash: sha256(token), expiresAt: new Date(p.createdAt.getTime() + CLAIM_TTL_DAYS * DAY), createdAt: p.createdAt, mode },
  });
  const payment = await tx.payment.create({
    data: { type: 'ESCROW', status: 'PENDING_CLAIM', mode, senderId: p.senderId, toPlatform: p.platform, toHandle: p.handle, toDisplayName: p.handle, toAvatarUrl: avatar(p.platform, p.handle), amount: p.amount, fee, note: p.note ?? null, escrowId: escrow.id, createdAt: p.createdAt },
  });
  const from = await userAccount(tx, p.senderId, mode);
  const esc = await getOrCreateAccount(tx, 'ESCROW', { mode });
  const ltx = await transfer(tx, { fromAccountId: from.id, toAccountId: esc.id, amount: p.amount, type: 'ESCROW_HOLD', mode, idempotencyKey: `escrow-hold:${escrow.id}`, metadata: { escrowId: escrow.id, paymentId: payment.id } });
  await collectFee(tx, { fromAccountId: from.id, fee, source: 'escrow', mode, idempotencyKey: `escrow-fee:${escrow.id}` });
  await tx.payment.update({ where: { id: payment.id }, data: { ledgerTxId: ltx.id } });
  return { escrow, payment, token, fee };
}

async function refundHeldEscrow(tx: Tx, escrowId: string, senderId: string, amount: bigint, fee: bigint, at: Date) {
  const esc = await getOrCreateAccount(tx, 'ESCROW', {});
  const sender = await userAccount(tx, senderId);
  const split = splitFee(fee);
  const burn = await getOrCreateAccount(tx, 'BURN_RESERVE', {});
  const holder = await getOrCreateAccount(tx, 'HOLDER_REWARDS', {});
  const ops = await getOrCreateAccount(tx, 'OPS', {});
  await postTransaction(tx, {
    type: 'ESCROW_REFUND',
    idempotencyKey: `escrow-refund:${escrowId}`,
    metadata: { escrowId, reason: 'expired' },
    entries: [
      { accountId: esc.id, amount, direction: 'DEBIT' },
      ...(split.burn > 0n ? [{ accountId: burn.id, amount: split.burn, direction: 'DEBIT' as const }] : []),
      ...(split.holderRewards > 0n ? [{ accountId: holder.id, amount: split.holderRewards, direction: 'DEBIT' as const }] : []),
      ...(split.ops > 0n ? [{ accountId: ops.id, amount: split.ops, direction: 'DEBIT' as const }] : []),
      { accountId: sender.id, amount: amount + fee, direction: 'CREDIT' },
    ],
  });
  await tx.escrow.update({ where: { id: escrowId }, data: { status: 'REFUNDED', refundedAt: at } });
  await tx.payment.updateMany({ where: { escrowId }, data: { status: 'REFUNDED' } });
}

/** Rename the old demo account (earlier seeds) to the current demo handle, everywhere it is shown. */
async function renameLegacyDemo(): Promise<void> {
  const first = ['car', 'yn'].join('');
  const legacy = `${first}yx80`;
  const legacyName = `${first[0]!.toUpperCase()}${first.slice(1)} Nyx`;
  const avatar = (platform: string) => `https://api.dicebear.com/9.x/glass/svg?seed=${platform}-jordanlee`;
  const u = await prisma.user.findUnique({ where: { primaryHandle: legacy } });
  if (u && !(await prisma.user.findUnique({ where: { primaryHandle: 'jordanlee' } }))) {
    await prisma.user.update({ where: { id: u.id }, data: { primaryHandle: 'jordanlee', displayName: 'Jordan Lee' } });
  }
  const ids = await prisma.identity.findMany({ where: { handleNormalised: legacy } });
  for (const i of ids) await prisma.identity.update({ where: { id: i.id }, data: { handle: 'jordanlee', handleNormalised: 'jordanlee', displayName: i.displayName.replace(new RegExp(first, 'i'), 'Jordan'), avatarUrl: avatar(i.platform) } });
  await prisma.user.updateMany({ where: { displayName: legacyName }, data: { displayName: 'Jordan Lee' } });
  await prisma.payment.updateMany({ where: { toHandle: legacy }, data: { toHandle: 'jordanlee', toDisplayName: 'Jordan Lee' } });
  await prisma.moneyRequest.updateMany({ where: { toHandle: legacy }, data: { toHandle: 'jordanlee' } });
  for (const [from, to] of [[`tip-${legacy}`, 'tip-jordanlee'], [`${first}-coffee`, 'jordan-coffee'], [`${first}-anything`, 'jordan-anything']]) {
    if (!(await prisma.paymentLink.findUnique({ where: { slug: to } }))) await prisma.paymentLink.updateMany({ where: { slug: from }, data: { slug: to } });
  }
}

export async function seed(): Promise<{ seeded: boolean; sandboxKey?: string; claimUrl?: string }> {
  await renameLegacyDemo();
  const existing = await prisma.user.findUnique({ where: { primaryHandle: 'jordanlee' } });
  if (existing) {
    console.log('[seed] @jordanlee already exists, skipping (idempotent).');
    return { seeded: false };
  }
  const webUrl = (process.env.WEB_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const out = await prisma.$transaction(
    async (tx) => {
      // Serialise concurrent boots (SEED_ON_START on several instances) and re-check inside the lock.
      await advisoryLock(tx, 'smoney:seed');
      if (await tx.user.findUnique({ where: { primaryHandle: 'jordanlee' }, select: { id: true } })) return null;
      const by: Record<string, { id: string }> = {};
      for (const u of USERS) by[u.handle] = await createSeedUser(tx, u);
      const jordan = by.jordanlee!;

      // ---- Add money: an on-ramp order + deposits on every network ----
      const onramp = await tx.onRampOrder.create({ data: { userId: jordan.id, provider: 'mock', providerOrderId: 'mock_ord_seed_1', method: 'card', amountUsdc: toMicro('250'), youPayFiat: 255.05, fiatCurrency: 'USD', providerFee: toMicro('4.05'), smoneySpread: toMicro('1.25'), status: 'COMPLETED', providerEventId: 'mock_evt_seed_1', createdAt: ago(20) } });
      const onrampTx = await creditUserFrom(tx, { userId: jordan.id, amount: toMicro('250'), source: 'ONRAMP_CLEARING', type: 'ONRAMP', idempotencyKey: `onramp:${onramp.id}`, metadata: { orderId: onramp.id, provider: 'mock' } });
      await tx.onRampOrder.update({ where: { id: onramp.id }, data: { ledgerTxId: onrampTx.id } });
      for (const u of USERS.filter((x) => x.handle !== 'jordanlee' && x.handle !== 'admin')) {
        await creditUserFrom(tx, { userId: by[u.handle]!.id, amount: toMicro('300'), source: 'ONRAMP_CLEARING', type: 'ONRAMP', idempotencyKey: `seed-onramp:${u.handle}`, metadata: { seed: true } });
      }

      const networks: { id: NetworkId; token: 'USDC' | 'USDT'; amount: string }[] = [
        { id: 'elysium', token: 'USDC', amount: '120' },
        { id: 'hyperliquid', token: 'USDT', amount: '80' },
        { id: 'solana', token: 'USDC', amount: '40' },
        { id: 'ethereum', token: 'USDC', amount: '60' },
        { id: 'base', token: 'USDC', amount: '25' },
        { id: 'bnb', token: 'USDT', amount: '30' },
        { id: 'tron', token: 'USDT', amount: '50' },
      ];
      for (const [i, n] of networks.entries()) {
        const address = fakeAddress(n.id, jordan.id);
        await tx.depositAddress.create({ data: { userId: jordan.id, network: n.id, address } });
        const amount = toMicro(n.amount);
        const credited = n.token === 'USDT' ? usdtToUsdc(amount) : amount;
        const dep = await tx.deposit.create({ data: { userId: jordan.id, network: n.id, token: n.token, address, txHash: `0x${hex(`dep-${n.id}`, 64)}`, amount, creditedUsdc: credited, confirmations: 64, status: i % 2 === 0 ? 'SWEPT' : 'CREDITED', sweepTxHash: i % 2 === 0 ? `0x${hex(`sweep-${n.id}`, 64)}` : null, createdAt: ago(15 - i) } });
        const ltx = await creditUserFrom(tx, { userId: jordan.id, amount: credited, source: 'CHAIN_DEPOSITS', type: 'DEPOSIT', idempotencyKey: `deposit:${dep.id}`, metadata: { depositId: dep.id, network: n.id, token: n.token, originalAmount: amount.toString() } });
        await tx.deposit.update({ where: { id: dep.id }, data: { ledgerTxId: ltx.id } });
      }
      // one still confirming (not credited yet)
      await tx.deposit.create({ data: { userId: jordan.id, network: 'elysium', token: 'USDC', address: fakeAddress('elysium', jordan.id), txHash: `0x${hex('dep-confirming', 64)}`, amount: toMicro('15'), confirmations: 1, status: 'CONFIRMING', createdAt: ago(0, 1) } });
      await tx.depositRecovery.create({ data: { userId: by.tunde!.id, network: 'polygon', txHash: `0x${hex('recovery', 64)}`, token: 'USDC', amount: '42.00', status: 'OPEN', notes: 'Sent on an unsupported network' } });

      // ---- Payments ----
      // internal (instant)
      const internal = await tx.payment.create({ data: { type: 'INTERNAL', status: 'COMPLETED', senderId: jordan.id, recipientId: by.maria!.id, toPlatform: 'x', toHandle: 'maria', toPlatformUserId: mockPlatformUserId('x', 'maria'), toDisplayName: 'Maria Santos', toAvatarUrl: avatar('x', 'maria'), amount: toMicro('20'), fee: 0n, note: 'Lunch 🍜', createdAt: ago(6) } });
      const intTx = await transfer(tx, { fromAccountId: (await userAccount(tx, jordan.id)).id, toAccountId: (await userAccount(tx, by.maria!.id)).id, amount: toMicro('20'), type: 'PAYMENT', idempotencyKey: `payment:${internal.id}`, metadata: { paymentId: internal.id } });
      await tx.payment.update({ where: { id: internal.id }, data: { ledgerTxId: intTx.id } });
      const incoming = await tx.payment.create({ data: { type: 'INTERNAL', status: 'COMPLETED', senderId: by['maria.lopez']!.id, recipientId: jordan.id, toPlatform: 'x', toHandle: 'jordanlee', toPlatformUserId: mockPlatformUserId('x', 'jordanlee'), toDisplayName: 'Jordan Lee', toAvatarUrl: avatar('x', 'jordanlee'), amount: toMicro('35'), fee: 0n, note: 'Thanks for the clip', createdAt: ago(3) } });
      await transfer(tx, { fromAccountId: (await userAccount(tx, by['maria.lopez']!.id)).id, toAccountId: (await userAccount(tx, jordan.id)).id, amount: toMicro('35'), type: 'PAYMENT', idempotencyKey: `payment:${incoming.id}`, metadata: { paymentId: incoming.id } });

      // pending escrow (claim link printed below)
      const pending = await holdEscrow(tx, { senderId: jordan.id, platform: 'tiktok', handle: 'newfriend.23', amount: toMicro('25'), createdAt: ago(2), note: 'Welcome to Smoney!' });

      // claimed escrow: ada sent to instagram @kofi.gh, kofi linked that account and claimed
      await tx.identity.create({ data: { userId: by.kofi!.id, platform: 'instagram', platformUserId: mockPlatformUserId('instagram', 'kofi.gh'), handle: 'kofi.gh', handleNormalised: 'kofi.gh', displayName: 'Kofi Mensah', avatarUrl: avatar('instagram', 'kofi.gh') } });
      const claimed = await holdEscrow(tx, { senderId: by.ada!.id, platform: 'instagram', handle: 'kofi.gh', amount: toMicro('40'), createdAt: ago(9), note: 'For the design work' });
      await transfer(tx, { fromAccountId: (await getOrCreateAccount(tx, 'ESCROW', {})).id, toAccountId: (await userAccount(tx, by.kofi!.id)).id, amount: toMicro('40'), type: 'ESCROW_CLAIM', idempotencyKey: `escrow-claim:${claimed.escrow.id}`, metadata: { escrowId: claimed.escrow.id } });
      await tx.escrow.update({ where: { id: claimed.escrow.id }, data: { status: 'CLAIMED', claimedByUserId: by.kofi!.id, claimedAt: ago(8) } });
      await tx.payment.update({ where: { id: claimed.payment.id }, data: { status: 'CLAIMED', recipientId: by.kofi!.id } });
      await tx.claim.create({ data: { escrowId: claimed.escrow.id, userId: by.kofi!.id, success: true, createdAt: ago(8) } });

      // expired escrow, ready for the refund job (created 31 days ago)
      await holdEscrow(tx, { senderId: by.lena!.id, platform: 'x', handle: 'ghost_user', amount: toMicro('15'), createdAt: ago(31), note: 'Coffee money' });

      // refunded payment (expired 10 days ago, refunded incl. fee)
      const refunded = await holdEscrow(tx, { senderId: by.devon!.id, platform: 'youtube', handle: 'quietcreator', amount: toMicro('12'), createdAt: ago(40) });
      await refundHeldEscrow(tx, refunded.escrow.id, by.devon!.id, toMicro('12'), refunded.fee, ago(10));

      // a pending request to jordanlee
      await tx.moneyRequest.create({ data: { requesterId: by.tunde!.id, payerId: jordan.id, toPlatform: 'x', toHandle: 'jordanlee', amount: toMicro('18.50'), note: 'Concert tickets', shareToken: randomToken(16), createdAt: ago(1) } });

      // ---- Cash out in every state ----
      const bene = await tx.beneficiary.create({ data: { userId: jordan.id, country: 'NG', bankId: 'ng-gtb', bankName: 'GTBank', accountName: 'Jordan Lee', fieldsEnc: encrypt(JSON.stringify({ accountNumber: '0123456789' })), last4: '6789' } });
      const payoutStates = [
        { status: 'PROCESSING', amount: '50', days: 0 },
        { status: 'SENT', amount: '100', days: 4 },
        { status: 'FAILED', amount: '30', days: 7, reason: 'The bank rejected the account number. Your money is back in your balance.' },
        { status: 'REFUNDED', amount: '20', days: 12, reason: 'Payout reversed by the bank.' },
      ] as const;
      for (const [i, s] of payoutStates.entries()) {
        const amount = toMicro(s.amount);
        const q = quoteCashOut(amount, 1550);
        const quote = await tx.offRampQuote.create({ data: { userId: jordan.id, provider: 'mock', amountUsdc: amount, feeUsdc: q.fee, fxRate: q.effectiveRate, receiveAmount: q.receiveAmount, receiveCurrency: 'NGN', country: 'NG', etaMinutes: 5, expiresAt: ago(s.days, -1), usedAt: ago(s.days), createdAt: ago(s.days) } });
        const payout = await tx.offRampPayout.create({ data: { userId: jordan.id, provider: 'mock', providerPayoutId: `mock_po_seed_${i}`, quoteId: quote.id, beneficiaryId: bene.id, amountUsdc: amount, feeUsdc: q.fee, fxRate: q.effectiveRate, receiveAmount: q.receiveAmount, receiveCurrency: 'NGN', country: 'NG', status: s.status, failureReason: 'reason' in s ? s.reason : null, createdAt: ago(s.days) } });
        const user = await userAccount(tx, jordan.id);
        const clearing = await getOrCreateAccount(tx, 'OFFRAMP_CLEARING', {});
        const ltx = await transfer(tx, { fromAccountId: user.id, toAccountId: clearing.id, amount: q.netUsdc, type: 'CASHOUT', idempotencyKey: `payout:${payout.id}`, metadata: { payoutId: payout.id } });
        await collectFee(tx, { fromAccountId: user.id, fee: q.fee, source: 'cashout', idempotencyKey: `payout-fee:${payout.id}` });
        await tx.offRampPayout.update({ where: { id: payout.id }, data: { ledgerTxId: ltx.id } });
        if (s.status === 'FAILED' || s.status === 'REFUNDED') {
          // refund the net amount from clearing and reverse the fee out of the fee buckets
          const split = splitFee(q.fee);
          const burn = await getOrCreateAccount(tx, 'BURN_RESERVE', {});
          const holder = await getOrCreateAccount(tx, 'HOLDER_REWARDS', {});
          const ops = await getOrCreateAccount(tx, 'OPS', {});
          await postTransaction(tx, {
            type: 'CASHOUT_REFUND',
            idempotencyKey: `payout-refund:${payout.id}`,
            metadata: { payoutId: payout.id },
            entries: [
              { accountId: clearing.id, amount: q.netUsdc, direction: 'DEBIT' },
              { accountId: burn.id, amount: split.burn, direction: 'DEBIT' },
              { accountId: holder.id, amount: split.holderRewards, direction: 'DEBIT' },
              { accountId: ops.id, amount: split.ops, direction: 'DEBIT' },
              { accountId: user.id, amount, direction: 'CREDIT' },
            ],
          });
        }
      }

      // ---- KYC + card with transactions ----
      await tx.kycCase.create({ data: { userId: jordan.id, provider: 'mock', providerCaseId: 'mock_kyc_seed_jordan', status: 'APPROVED', level: 'FULL', createdAt: ago(25) } });
      await tx.kycCase.create({ data: { userId: by.admin!.id, provider: 'mock', providerCaseId: 'mock_kyc_seed_admin', status: 'APPROVED', level: 'FULL' } });
      const holderRow = await tx.cardholder.create({ data: { userId: jordan.id, provider: 'mock', providerCardholderId: 'mock_ch_seed_jordan' } });
      const card = await tx.card.create({ data: { cardholderId: holderRow.id, providerCardId: 'mock_card_seed_jordan', network: 'mastercard', last4: '4444', expMonth: 12, expYear: new Date().getFullYear() + 3, status: 'ACTIVE', limits: { perTransaction: '1000.00', daily: '2500.00', monthly: '15000.00', online: true, inStore: true } } });
      const cardTxs = [
        { merchant: 'Spotify', amount: '9.99', status: 'SETTLED', days: 5 },
        { merchant: 'Uber', amount: '14.20', status: 'SETTLED', days: 2 },
        { merchant: 'Blue Bottle Coffee', amount: '6.50', status: 'AUTHORIZED', days: 0 },
        { merchant: 'Luxury Watches Ltd', amount: '4200.00', status: 'DECLINED', days: 1, reason: 'Over your per-transaction limit' },
      ] as const;
      for (const [i, t] of cardTxs.entries()) {
        let ledgerTxId: string | null = null;
        if (t.status !== 'DECLINED') {
          const funding = await getOrCreateAccount(tx, 'CARD_FUNDING', {});
          const ltx = await transfer(tx, { fromAccountId: (await userAccount(tx, jordan.id)).id, toAccountId: funding.id, amount: toMicro(t.amount), type: 'CARD_SPEND', idempotencyKey: `card-seed:${i}`, metadata: { merchant: t.merchant } });
          ledgerTxId = ltx.id;
        }
        await tx.cardTransaction.create({ data: { cardId: card.id, providerTxId: `mock_ctx_seed_${i}`, merchant: t.merchant, amount: toMicro(t.amount), status: t.status, declineReason: 'reason' in t ? t.reason : null, ledgerTxId, createdAt: ago(t.days, 2) } });
      }

      // ---- Payment links ----
      await tx.paymentLink.createMany({
        data: [
          { userId: jordan.id, slug: 'jordan-coffee', type: 'FIXED', amount: toMicro('5'), note: 'Buy me a coffee', views: 42, paymentsCount: 3, totalReceived: toMicro('15') },
          { userId: jordan.id, slug: 'jordan-anything', type: 'OPEN', note: 'Pay what you like', views: 12 },
          { userId: jordan.id, slug: 'tip-jordanlee', type: 'TIP', suggestedAmounts: [toMicro('3'), toMicro('5'), toMicro('10')], note: 'Tip me', views: 230, paymentsCount: 9, totalReceived: toMicro('57') },
        ],
      });

      // ---- Developer: sandbox API key + webhook ----
      const sandboxKey = `sm_test_${randomToken(24)}`;
      await tx.apiKey.create({ data: { userId: jordan.id, name: 'Demo sandbox key', prefix: sandboxKey.slice(0, 12), keyHash: sha256(sandboxKey), scopes: ['read', 'payments:write', 'links:write', 'webhooks:write'], mode: 'SANDBOX' } });
      await creditUserFrom(tx, { userId: jordan.id, amount: toMicro('10000'), source: 'COMPANY_FLOAT', type: 'SANDBOX_FUNDING', mode: 'SANDBOX', idempotencyKey: `sandbox-fund:${jordan.id}` });
      await tx.webhook.create({ data: { userId: jordan.id, url: 'https://example.com/webhooks/smoney', secretEnc: encrypt(`whsec_${randomToken(24)}`), events: ['payment.created', 'payment.claimed', 'payment.refunded'], mode: 'SANDBOX' } });

      // ---- Token: burns, staking, rewards ----
      const burns = [
        { usd: '120.00', tokens: 48000n, price: 0.0025, days: 1 },
        { usd: '104.50', tokens: 43541n, price: 0.0024, days: 4 },
        { usd: '131.20', tokens: 59636n, price: 0.0022, days: 8 },
        { usd: '100.00', tokens: 50000n, price: 0.002, days: 13 },
        { usd: '156.80', tokens: 87111n, price: 0.0018, days: 20 },
      ];
      for (const [i, b] of burns.entries()) await tx.burnRecord.create({ data: { usdSpent: toMicro(b.usd), tokensBurned: b.tokens, price: b.price, buyTxHash: `0x${hex(`buy-${i}`, 64)}`, burnTxHash: `0x${hex(`burn-${i}`, 64)}`, chain: 'elysium', createdAt: ago(b.days) } });
      await tx.stakePosition.create({ data: { userId: jordan.id, amount: 12000n, tier: 'SILVER', rewardsClaimed: toMicro('3.10'), rewardsPending: toMicro('1.42'), createdAt: ago(18) } });
      await tx.stakePosition.create({ data: { userId: by.ada!.id, amount: 1500n, tier: 'BRONZE', rewardsPending: toMicro('0.18'), createdAt: ago(10) } });
      await tx.rewardDistribution.create({ data: { total: toMicro('4.20'), stakers: 2, createdAt: ago(7) } });

      // ---- Risk flag ----
      await tx.riskFlag.create({ data: { userId: by.devon!.id, kind: 'velocity', severity: 2, details: { reason: '6 payments to new recipients in 10 minutes' } as Prisma.InputJsonValue, status: 'OPEN' } });

      // ---- Notifications ----
      await tx.notification.createMany({
        data: [
          { userId: jordan.id, type: 'payment.received', title: '@maria.lopez sent you $35.00', body: '"Thanks for the clip"', createdAt: ago(3) },
          { userId: jordan.id, type: 'request.received', title: '@tunde requested $18.50', body: '"Concert tickets"', createdAt: ago(1) },
          { userId: jordan.id, type: 'deposit.credited', title: '$120.00 added from Elysium', body: 'Your deposit is in your balance.', createdAt: ago(15), readAt: ago(14) },
        ],
      });

      return { sandboxKey, claimUrl: `${webUrl}/claim/${pending.token}` };
    },
    { timeout: 120_000, maxWait: 20_000 },
  );
  if (!out) {
    console.log('[seed] Another process seeded first, skipping.');
    return { seeded: false };
  }
  console.log('[seed] Done. Demo users: jordanlee, maria (x), maria_instagram (instagram @maria), maria.lopez, tunde, ada, kofi, lena, devon, admin (ADMIN).');
  console.log(`[seed] Sandbox API key (shown once, store it now): ${out.sandboxKey}`);
  console.log(`[seed] Pending claim link (tiktok @newfriend.23): ${out.claimUrl}`);
  return { seeded: true, ...out };
}

/** For boot-time use (e.g. demo deploys): seed only when the database has no demo data. */
export async function seedIfEmpty(): Promise<boolean> {
  try {
    const r = await seed();
    return r.seeded;
  } catch (err) {
    // A concurrent seeder won the race (unique violation): the data exists, which is what we want.
    if ((err as { code?: string }).code === 'P2002') return false;
    throw err;
  }
}

const isMain = (() => {
  try {
    return import.meta.url === pathToFileURL(process.argv[1] ?? '').href;
  } catch {
    return false;
  }
})();

if (isMain) {
  // --if-empty is accepted for clarity; seeding is always skipped when demo data exists.
  seed()
    .then(() => prisma.$disconnect())
    .catch(async (err) => {
      console.error('[seed] failed:', err instanceof Error ? err.message : err);
      await prisma.$disconnect();
      process.exit(1);
    });
}
