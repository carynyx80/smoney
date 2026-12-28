import { prisma } from '@okxmoney/db';
import { toMicro } from '@okxmoney/shared';
import { creditUserFrom } from './ledger';

export const SANDBOX_STARTING_BALANCE = toMicro('10000');

/** Sandbox (sm_test_) callers get fake money on a separate ledger, funded once with $10,000. */
export async function ensureSandboxFunded(userId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await creditUserFrom(tx, {
      userId,
      amount: SANDBOX_STARTING_BALANCE,
      source: 'COMPANY_FLOAT',
      type: 'SANDBOX_FUNDING',
      mode: 'SANDBOX',
      idempotencyKey: `sandbox-fund:${userId}`,
      metadata: { reason: 'sandbox starting balance' },
    });
  });
}
