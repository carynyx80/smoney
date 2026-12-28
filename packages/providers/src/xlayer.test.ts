import { afterEach, describe, expect, it, vi } from 'vitest';
import { BURN_ADDRESS, CHAINS, getChain, HOME_CHAIN, NETWORK_IDS, networkName, NetworkSchema, txUrl } from '@okxmoney/shared';
import { computeFeatures, createProviders, ERC20_TRANSFER_TOPIC, EvmChainWatcher, isTxSuperseded, KNOWN_TOKENS } from './index';
import { keccak256 } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';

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
  it('is the only network', () => {
    expect(NETWORK_IDS).toEqual(['xlayer']);
    expect(HOME_CHAIN).toMatchObject({ id: 'xlayer', kind: 'evm', chainId: 196 });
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
    // The last 100 blocks before the cursor are read again.
    expect(ranges).toEqual([[901, 1000], [1001, 1100], [1101, 1200], [1201, 1250]]);
    expect(r.cursor).toBe('1250');
    expect(r.deposits).toEqual([expect.objectContaining({ network: 'xlayer', token: 'USDC', amount: 5_000_000n, from: SENDER, address: COMPANY, confirmations: 101 })]);
  });

  it('catches up at most 1000 blocks per poll', async () => {
    rpc((method) => (method === 'eth_blockNumber' ? hex(9_999) : []));
    expect((await new EvmChainWatcher('xlayer', env).poll([COMPANY], '1000')).cursor).toBe('2000');
  });

  it('starts at the configured block, and never moves the cursor back when a node lags', async () => {
    rpc((method) => (method === 'eth_blockNumber' ? hex(9_999) : []));
    const e = { ...env, DEPOSIT_START_BLOCK_XLAYER: '5000' };
    expect((await new EvmChainWatcher('xlayer', e).poll([COMPANY], null)).cursor).toBe('5999');
    expect((await new EvmChainWatcher('xlayer', e).poll([COMPANY], '10500')).cursor).toBe('10500');
    expect((await new EvmChainWatcher('xlayer', e).poll([], null)).cursor).toBe('9999');
  });

  it('only gives up on a signed transfer when its nonce was used and it never landed', async () => {
    const acct = privateKeyToAccount(`0x${'11'.repeat(32)}`);
    const signed = await acct.signTransaction({ chainId: 196, type: 'eip1559', nonce: 7, to: TOKEN as `0x${string}`, gas: 90_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n });
    const hash = keccak256(signed);
    let nonce = 7, receipt: unknown = null;
    rpc((method) => method === 'eth_chainId' ? hex(196) : method === 'eth_blockNumber' ? hex(5_000) : method === 'eth_getTransactionCount' ? hex(nonce) : method === 'eth_getTransactionReceipt' ? receipt : null);
    const e = { ...env, RPC_XLAYER: 'https://rpc-nonce.example' };
    expect(await isTxSuperseded(e, 'xlayer', acct.address, signed, hash)).toBe(false);
    nonce = 8;
    expect(await isTxSuperseded(e, 'xlayer', acct.address, signed, hash)).toBe(true);
    receipt = { transactionHash: hash, blockNumber: hex(4_000), status: '0x1', logs: [], type: '0x2', gasUsed: hex(1), cumulativeGasUsed: hex(1), effectiveGasPrice: hex(1), transactionIndex: hex(0) };
    expect(await isTxSuperseded(e, 'xlayer', acct.address, signed, hash)).toBe(false);
  });

  it('reads $Okxmoney supply without the burned tokens', async () => {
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

  it('rejects every retired network but still names and links old records', () => {
    for (const n of ['solana', 'ethereum', 'base', 'bnb', 'tron', 'hyperliquid']) {
      expect(NetworkSchema.safeParse(n).success).toBe(false);
      expect(getChain(n)).toBeUndefined();
      expect(txUrl(n, 'abc')).toMatch(/^https:\/\/.*abc$/);
    }
    expect(NetworkSchema.safeParse('solana').error!.issues[0]!.message).toMatch(/only supports X Layer/);
    expect(networkName('bnb')).toBe('BNB Chain');
    // never supported, or a hostile value: shown as is, no link, no crash
    for (const n of ['polygon', '', 'constructor', '__proto__']) { expect(networkName(n)).toBe(n); expect(txUrl(n, 'abc')).toBeNull(); }
  });

  it('ignores leftover settings of removed networks', () => {
    const leftovers = {
      LIVE_NETWORKS: 'hyperliquid,solana', RPC_ELYSIUM: 'https://rpc.example', RPC_HYPERLIQUID: 'https://rpc.example', RPC_SOLANA: 'https://rpc.example',
      COMPANY_WALLET_HYPERLIQUID: COMPANY, TOKEN_ADDRESS_HYPERLIQUID_USDC: TOKEN, SOLANA_HOT_WALLET_SECRET_KEY: 'not-a-key', OKXMONEY_TOKEN_CHAIN: 'solana',
    };
    expect(createProviders({ ...base, ...leftovers }).features).toMatchObject({ networks: [], deposits: false, withdrawals: false });
    const p = createProviders({ ...base, ...env, ...leftovers });
    expect(p.features.networks).toEqual(['xlayer']);
    expect(Object.keys(p.chains)).toEqual(['xlayer']);
    expect(p.token.chain).toBe('xlayer');
    expect(createProviders({ ...base, ...leftovers, PAPER_MODE: true }).features.networks).toEqual(['xlayer']);
  });

  it('only takes a 0x address as the company wallet', () => {
    expect(computeFeatures({ ...env, COMPANY_WALLET_XLAYER: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }, false).networks).toEqual([]);
  });

  it('credits only transfers of the known stablecoins to the company wallet in a claimed transaction', async () => {
    const usdt = KNOWN_TOKENS.xlayer!.USDT!.address;
    const log = (address: string, to: string, i: number) => ({ address, data: hex(7_000_000n), topics: [ERC20_TRANSFER_TOPIC, topic(SENDER), topic(to)], logIndex: hex(i) });
    let status = '0x1';
    rpc((m) => (m === 'eth_blockNumber' ? hex(130) : { blockNumber: hex(100), status, logs: [log(usdt, COMPANY, 0), log(TOKEN, COMPANY, 1), log(usdt, SENDER, 2)] }));
    const w = new EvmChainWatcher('xlayer', env);
    expect(await w.transfersInTx('0xt', COMPANY)).toEqual([expect.objectContaining({ token: 'USDT', amount: 7_000_000n, from: SENDER, logIndex: 0, confirmations: 31 })]);
    status = '0x0';
    expect(await w.transfersInTx('0xt', COMPANY)).toEqual([]);
  });

  it('never shows a Solana mint as an X Layer token', () => {
    const mint = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
    expect(createProviders({ ...base, ...env, OKXMONEY_TOKEN_ADDRESS: mint }).token.address).toBeNull();
  });
});
