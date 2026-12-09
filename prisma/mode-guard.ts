/**
 * Runs on every API start, after migrations and before the server.
 *   PAPER_MODE=false on a database that holds paper (test) data -> refuse to start, unless
 *     MAINNET_WIPE_CONFIRM=wipe-paper-data, in which case every app table is emptied once and the
 *     database is marked mainnet. Test balances can never turn into real money.
 *   PAPER_MODE=true on a mainnet database -> refuse to start, unless PAPER_SWITCH_CONFIRM=wipe-mainnet-data
 *     and the database has never held a real deposit, withdrawal, on-ramp order or payout.
 *   Empty database -> marked with the current mode.
 */
import { prisma, readDbMode, setDbMode, wantedMode, wipeAppData, WIPE_CONFIRM_PHRASE } from '../packages/db/src/index';

const PAPER_SWITCH_PHRASE = 'wipe-mainnet-data';

async function main() {
  const want = wantedMode();
  const have = await readDbMode(prisma);
  if (have === null) {
    await setDbMode(prisma, want);
    console.log(`[mode-guard] empty database marked ${want}`);
    return;
  }
  if (have === want) {
    await setDbMode(prisma, want);
    console.log(`[mode-guard] database mode ${want}: ok`);
    return;
  }
  if (want === 'mainnet' && have === 'paper') {
    if ((process.env.MAINNET_WIPE_CONFIRM ?? '').trim() !== WIPE_CONFIRM_PHRASE) {
      console.error(`[mode-guard] REFUSING TO START: PAPER_MODE=false but this database holds paper-mode test data (fake balances).
  To go live, set MAINNET_WIPE_CONFIRM=${WIPE_CONFIRM_PHRASE} once. Every user, balance and transaction in it will be deleted.`);
      process.exit(1);
    }
    const n = await wipeAppData(prisma);
    await setDbMode(prisma, 'mainnet');
    console.warn(`[mode-guard] paper data wiped (${n} tables emptied); database is now mainnet`);
    return;
  }
  // want paper, have mainnet: allowed only with an explicit phrase AND when no real money ever moved.
  if ((process.env.PAPER_SWITCH_CONFIRM ?? '').trim() !== PAPER_SWITCH_PHRASE) {
    console.error(`[mode-guard] REFUSING TO START: PAPER_MODE=true on a mainnet database.
  To switch back to the test-money beta, set PAPER_SWITCH_CONFIRM=${PAPER_SWITCH_PHRASE} once (only works if no real money has moved).`);
    process.exit(1);
  }
  const [deposits, withdrawals, onramps, payouts] = await Promise.all([
    prisma.deposit.count(), prisma.chainWithdrawal.count(), prisma.onRampOrder.count(), prisma.offRampPayout.count(),
  ]);
  if (deposits + withdrawals + onramps + payouts > 0) {
    console.error(`[mode-guard] REFUSING TO START: this mainnet database has real money records (${deposits} deposits, ${withdrawals} withdrawals, ${onramps} on-ramp orders, ${payouts} payouts). Use a separate database for the beta.`);
    process.exit(1);
  }
  const n = await wipeAppData(prisma);
  await setDbMode(prisma, 'paper');
  console.warn(`[mode-guard] mainnet database had no real money; ${n} tables emptied; database is now paper (beta)`);
}

main()
  .catch((err) => { console.error('[mode-guard] failed', err); process.exit(1); })
  .finally(() => prisma.$disconnect());
