import { afterEach, describe, expect, it, vi } from 'vitest';
import { BURN_ADDRESS, CHAINS, HOME_CHAIN, txUrl } from '@okxmoney/shared';
import { computeFeatures, createProviders, ERC20_TRANSFER_TOPIC, EvmChainWatcher, KNOWN_TOKENS } from './index';

const COMPANY = '0x71f3b571ae92f76086c09051626ec5dc9db9e6dc';
const SENDER = '0x00000000000000000000000000000000000000aa';
const TOKEN = '0x00000000000000000000000000000000000000bb';
const env = { RPC_XLAYER: 'https://rpc.example', COMPANY_WALLET_XLAYER: COMPANY };
const topic = (a: string) => `0x${a.slice(2).padStart(64, '0')}`;
const hex = (n: bigint | number) => `0x${n.toString(16)}`;

/** Fake JSON-RPC: answers each call with handler(method, params). */
function rpc(handler: (method: string, params: any[]) => unknown) {
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: { body: string }) => {
    const { id, method, params } = JSON.parse(init.body);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id, result: handler(method, params) }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
}
afterEach(() => vi.unstubAllGlobals());

const base = { PAPER_MODE: false, ONRAMP_PROVIDER: '', OFFRAMP_PROVIDER: '', CARD_ISSUER: '', KYC_PROVIDER: '', OTP_PROVIDER: '' };

describe('X Layer home chain', () => {
  it('is the only home chain, first in the list', () => {
    expect(HOME_CHAIN).toMatchObject({ id: 'xlayer', kind: 'evm', chainId: 196 });
    expect(CHAINS[0]!.id).toBe('xlayer');
    expect(CHAINS.filter((c) => c.isHome)).toHaveLength(1);
    expect(txUrl('xlayer', '0xabc')).toBe('https://www.okx.com/web3/explorer/xlayer/tx/0xabc');
  });

  it('goes live with an RPC and company wallet; withdrawals need the EVM hot wallet', () => {
    expect(computeFeatures({ RPC_XLAYER: 'https://rpc.example' }, false).networks).toEqual([]);
    const f = computeFeatures(env, false);
    expect(f.networks).toEqual(['xlayer']);
    expect(f.tokens.xlayer).toEqual(['USDC', 'USDT']);
    expect(f.withdrawals).toBe(false);
    expect(computeFeatures({ ...env, HOT_WALLET_PRIVATE_KEY: '0x' + '11'.repeat(32) }, false).withdrawNetworks).toEqual(['xlayer']);
  });

  it('reads logs in 100-block windows without gaps and credits native USDC', async () => {
    const ranges: [number, number][] = [];
    const usdc = KNOWN_TOKENS.xlayer!.USDC!.address;
    rpc((method, [q]) => {
      if (method === 'eth_blockNumber') return hex(1250);
      const from = Number(q.fromBlock), to = Number(q.toBlock);
      if (q.address !== usdc) return [];
      ranges.push([from, to]);
      return from <= 1150 && 1150 <= to ? [{ transactionHash: '0xt', blockNumber: hex(1150), logIndex: '0x2', data: hex(5_000_000n), topics: [ERC20_TRANSFER_TOPIC, topic(SENDER), topic(COMPANY)] }] : [];
    });
    const r = await new EvmChainWatcher('xlayer', env).poll([COMPANY], '1000');
    expect(ranges).toEqual([[1001, 1100], [1101, 1200], [1201, 1250]]);
    expect(r.cursor).toBe('1250');
    expect(r.deposits).toEqual([expect.objectContaining({ network: 'xlayer', token: 'USDC', amount: 5_000_000n, from: SENDER, address: COMPANY, confirmations: 101 })]);
  });

  it('catches up at most 1000 blocks per poll', async () => {
    rpc((method) => (method === 'eth_blockNumber' ? hex(9_999) : []));
    expect((await new EvmChainWatcher('xlayer', env).poll([COMPANY], '1000')).cursor).toBe('2000');
  });

  it('reads $OMY supply without the burned tokens', async () => {
    rpc((_m, [call]) => {
      if (call.data === '0x313ce567') return hex(18);
      if (call.data === '0x18160ddd') return hex(1_000_000_000n * 10n ** 18n);
      expect(call.data.toLowerCase()).toContain(BURN_ADDRESS.slice(2).toLowerCase());
      return hex(250n * 10n ** 18n);
    });
    const p = createProviders({ ...base, ...env, OKXMONEY_TOKEN_ADDRESS: TOKEN });
    expect(p.token).toMatchObject({ chain: 'xlayer', address: TOKEN });
    expect(await p.token.circulatingSupply()).toBe(999_999_750n);
  });

  it('never shows a Solana mint as an X Layer token', () => {
    const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    expect(createProviders({ ...base, ...env, OKXMONEY_TOKEN_ADDRESS: mint }).token.address).toBeNull();
    expect(createProviders({ ...base, RPC_SOLANA: 'https://rpc.example', OKXMONEY_TOKEN_CHAIN: 'solana', OKXMONEY_TOKEN_ADDRESS: mint }).token).toMatchObject({ chain: 'solana', address: mint });
  });
});
