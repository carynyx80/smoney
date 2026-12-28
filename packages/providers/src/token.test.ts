import { describe, expect, it } from 'vitest';
import { TOKEN_LAUNCH } from '@okxmoney/shared';
import { createProviders, isEvmAddress } from './index';

const base = { PAPER_MODE: true, APP_SECRET: 'test-secret' } as unknown as Parameters<typeof createProviders>[0];

describe('$Okxmoney contract', () => {
  it('is the official X Layer address unless the environment overrides it', () => {
    expect(isEvmAddress(TOKEN_LAUNCH.address)).toBe(true);
    expect(createProviders({ ...base }).token.address).toBe(TOKEN_LAUNCH.address);
    const other = '0x000000000000000000000000000000000000bEEF';
    expect(createProviders({ ...base, OKXMONEY_TOKEN_ADDRESS: other }).token.address).toBe(other);
  });
});
