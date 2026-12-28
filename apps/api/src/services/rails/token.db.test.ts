/** Paper-mode burns are simulated; with a real token live they must never look like real ones. */
import { afterAll, describe, expect, it } from 'vitest';
import { TOKEN_LAUNCH } from '@okxmoney/shared';

describe.skipIf(!process.env.DATABASE_URL)('public burn data (db)', () => {
  let id = '';
  afterAll(async () => {
    const { prisma } = await import('@okxmoney/db');
    if (id) await prisma.burnRecord.delete({ where: { id } });
  });

  it('shows the official contract but no simulated burns while on test money', async () => {
    const { prisma } = await import('@okxmoney/db');
    const { burnOverview } = await import('./token');
    id = (await prisma.burnRecord.create({ data: { usdSpent: 100_000_000n, tokensBurned: 8000n, price: 0.0125, buyTxHash: '0x1', burnTxHash: '0x2', chain: 'xlayer' } })).id;
    const o = await burnOverview();
    expect(o).toMatchObject({ tokenAddress: TOKEN_LAUNCH.address, burnsActive: false, totalBurned: '0', burnCount: 0, burns: [] });
  });
});
