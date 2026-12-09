/**
 * @smoney/providers: every external dependency behind an interface, with a deterministic mock
 * (forced when PAPER_MODE=true) and real/sandbox adapters selected by env.
 */
import type { NetworkId } from '@smoney/shared';
import { HealthTracker, instrument } from './health';
import type {
  BuybackProvider, CardIssuer, ChainWatcher, DepositAddressProvider, EmailSender, GasStation, KycProvider, OAuthProvider,
  OnRampProvider, OffRampProvider, OtpSender, ProfileResolver, ProviderHealth, PushSender, SocialNotifier, SwapProvider, TokenGateway,
} from './types';
import { envStr, type EnvBag } from './util';
import { createResolvers } from './resolvers';
import { createOAuth, type OAuthPlatform } from './oauth';
import { MockOnRamp } from './onramp/mock';
import { StripeOnRamp } from './onramp/stripe';
import { CoinbaseOnRamp } from './onramp/coinbase';
import { MoonPayOnRamp } from './onramp/moonpay';
import { TransakOnRamp } from './onramp/transak';
import { OnRampRouter } from './onramp/router';
import { MockOffRamp } from './offramp/mock';
import { YellowCardOffRamp } from './offramp/yellowcard';
import { BridgeOffRamp } from './offramp/bridge';
import { OffRampRouter, type OffRampWithCoverage } from './offramp/router';
import { createChainWatchers, HdDepositAddressProvider, MockDepositAddressProvider, MockGasStation, MockSwapProvider } from './chains';
import { createKyc } from './kyc';
import { createCardIssuer } from './card';
import { createOtp, MockEmailSender, MockPushSender, MockSocialNotifier } from './notify';
import { ElysiumTokenGateway, HyperliquidBuyback, MockBuyback, MockTokenGateway } from './token';

export * from './types';
export * from './util';
export * from './health';
export * from './resolvers';
export * from './oauth';
export * from './onramp/mock';
export * from './onramp/stripe';
export * from './onramp/coinbase';
export * from './onramp/moonpay';
export * from './onramp/transak';
export * from './onramp/router';
export * from './offramp/data';
export * from './offramp/mock';
export * from './offramp/yellowcard';
export * from './offramp/bridge';
export * from './offramp/router';
export * from './chains';
export * from './kyc';
export * from './card';
export * from './notify';
export * from './token';

export interface ProvidersEnv {
  PAPER_MODE: boolean;
  ONRAMP_PROVIDER: string;
  OFFRAMP_PROVIDER: string;
  CARD_ISSUER: string;
  KYC_PROVIDER: string;
  OTP_PROVIDER: string;
  [k: string]: unknown;
}

export interface Providers {
  /** x, tiktok, instagram, telegram, youtube, facebook, github */
  resolvers: ProfileResolver[];
  oauth: Record<OAuthPlatform, OAuthProvider>;
  onramp: OnRampRouter;
  offramp: OffRampRouter;
  chains: Record<NetworkId, ChainWatcher>;
  depositAddresses: DepositAddressProvider;
  swap: SwapProvider;
  gas: GasStation;
  kyc: KycProvider;
  card: CardIssuer;
  otp: OtpSender;
  email: EmailSender;
  push: PushSender;
  social: SocialNotifier;
  buyback: BuybackProvider;
  token: TokenGateway;
  /** Latency, error rate, last success and disabled flag for every provider (Admin > Provider health). */
  health(): ProviderHealth[];
  /** Admin switch. Disabled providers throw ProviderDisabledError and routers skip them. */
  setDisabled(name: string, disabled: boolean): void;
  /** True when every adapter is a mock. */
  readonly paperMode: boolean;
}

const ONRAMP_FACTORIES: Record<string, (env: EnvBag) => OnRampProvider> = {
  stripe: (e) => new StripeOnRamp(e),
  coinbase: (e) => new CoinbaseOnRamp(e),
  moonpay: (e) => new MoonPayOnRamp(e),
  transak: (e) => new TransakOnRamp(e),
};
const ONRAMP_KEYS: Record<string, string> = { stripe: 'STRIPE_SECRET_KEY', coinbase: 'COINBASE_ONRAMP_API_KEY', moonpay: 'MOONPAY_API_KEY', transak: 'TRANSAK_API_KEY' };

const OFFRAMP_FACTORIES: Record<string, (env: EnvBag) => OffRampWithCoverage> = {
  yellowcard: (e) => new YellowCardOffRamp(e),
  bridge: (e) => new BridgeOffRamp(e),
};
const OFFRAMP_KEYS: Record<string, string> = { yellowcard: 'YELLOWCARD_API_KEY', bridge: 'BRIDGE_API_KEY' };

/**
 * Router order outside paper mode: the provider named in env first, then every other adapter
 * whose key is set (as fallbacks). `mock` (or an unknown name) selects the mock alone.
 */
function routed<P>(preferred: string, factories: Record<string, (env: EnvBag) => P>, keys: Record<string, string>, env: EnvBag, mock: () => P): P[] {
  const pref = preferred.toLowerCase();
  if (!factories[pref]) return [mock()];
  const rest = Object.keys(factories).filter((n) => n !== pref && envStr(env, keys[n]!));
  return [pref, ...rest].map((n) => factories[n]!(env));
}

function toBool(v: unknown, dflt: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (v === undefined || v === null || v === '') return dflt;
  return !['false', '0', 'no', 'off'].includes(String(v).toLowerCase());
}

export function createProviders(env: ProvidersEnv): Providers {
  const paper = toBool(env.PAPER_MODE, true);
  const tracker = new HealthTracker();
  const I = <T extends { name: string; mode: 'mock' | 'sandbox' | 'live' }>(p: T): T => instrument(p, tracker);

  const onrampList: OnRampProvider[] = paper ? [new MockOnRamp()] : routed(env.ONRAMP_PROVIDER ?? 'mock', ONRAMP_FACTORIES, ONRAMP_KEYS, env, () => new MockOnRamp());
  const offrampList: OffRampWithCoverage[] = paper ? [new MockOffRamp()] : routed(env.OFFRAMP_PROVIDER ?? 'mock', OFFRAMP_FACTORIES, OFFRAMP_KEYS, env, () => new MockOffRamp());

  const chains = createChainWatchers(env, paper);
  const instrumentedChains = Object.fromEntries(Object.entries(chains).map(([k, w]) => [k, I(w)])) as Record<NetworkId, ChainWatcher>;

  const oauth = createOAuth(env, paper);
  const instrumentedOAuth = Object.fromEntries(Object.entries(oauth).map(([k, p]) => [k, I(p)])) as Record<OAuthPlatform, OAuthProvider>;

  const tokenAddress = envStr(env, 'SMONEY_TOKEN_ADDRESS') ?? null;
  const tokenChain = envStr(env, 'SMONEY_TOKEN_CHAIN') ?? 'elysium';
  const token: TokenGateway = !paper && tokenAddress && envStr(env, 'RPC_ELYSIUM') ? new ElysiumTokenGateway(env) : new MockTokenGateway(tokenChain, tokenAddress);

  return {
    paperMode: paper,
    resolvers: createResolvers(env, paper).map(I),
    oauth: instrumentedOAuth,
    onramp: new OnRampRouter(onrampList.map(I), tracker),
    offramp: new OffRampRouter(offrampList.map(I), tracker),
    chains: instrumentedChains,
    depositAddresses: I(paper ? new MockDepositAddressProvider() : new HdDepositAddressProvider(env)),
    swap: I(new MockSwapProvider()),
    gas: I(new MockGasStation()),
    kyc: I(createKyc(env, paper, String(env.KYC_PROVIDER ?? 'mock').toLowerCase())),
    card: I(createCardIssuer(env, paper, String(env.CARD_ISSUER ?? 'mock').toLowerCase())),
    otp: I(createOtp(env, paper, String(env.OTP_PROVIDER ?? 'mock').toLowerCase())),
    email: I(new MockEmailSender()),
    push: I(new MockPushSender()),
    social: I(new MockSocialNotifier()),
    buyback: I(paper ? new MockBuyback() : new HyperliquidBuyback(env)),
    token: I(token),
    health: () => tracker.all(),
    setDisabled: (name, disabled) => tracker.setDisabled(name, disabled),
  };
}
