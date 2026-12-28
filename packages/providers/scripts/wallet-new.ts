/**
 * Make a new master seed for Okxmoney. Run on YOUR machine:  pnpm wallet:new
 * Prints a 24-word phrase (paste it into Railway as HD_MASTER_SEED on the api and worker services,
 * and keep an offline backup) plus the public hot wallet address to fund with gas and payout USDC.
 * Nothing is saved or sent anywhere.
 */
import { english, generateMnemonic } from 'viem/accounts';
import { depositAccount, hotWallet } from '../src/chains/wallet';

const phrase = generateMnemonic(english, 256);
const env = { HD_MASTER_SEED: phrase };
console.log('\nHD_MASTER_SEED (secret, 24 words, write it down offline, never share or commit):\n');
console.log(`  ${phrase}\n`);
console.log(`Hot wallet address (public, fund it with gas + USDC on the EVM networks you enable): ${hotWallet(env).address}`);
console.log(`First deposit address (public, for reference):                           ${depositAccount(env, 0).address}\n`);
