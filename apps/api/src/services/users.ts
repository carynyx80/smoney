/**
 * Accounts and identities. Identities are keyed by (platform, platformUserId): `@john` on X and
 * `@john` on TikTok are different people, and accounts are NEVER merged by handle text alone.
 */
import { prisma, type Platform, type Prisma, type Role, type User } from '@okxmoney/db';
import { fromMicro, getTier, HANDLE_RULES, LIMITS, normaliseHandle, toMicro, type TierId } from '@okxmoney/shared';
import { env } from '../env';
import { audit } from '../lib/audit';
import { AppError, conflict, forbidden } from '../lib/errors';
import { assertCountryAllowed } from '../lib/http';
import { creditUserFrom, getOrCreateAccount, getUserBalance, type Tx } from './ledger';

export interface IdentityProfile {
  platform: Platform;
  platformUserId: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  followerCount?: number | null;
  verified?: boolean;
  phoneHash?: string | null;
}

export const DEMO_DEFAULT_HANDLE = 'jordanlee';
export const DEMO_STARTING_BALANCE = toMicro('500');

export function avatarFor(platform: string, handle: string): string {
  return `https://api.dicebear.com/9.x/glass/svg?seed=${encodeURIComponent(`${platform}-${handle}`)}`;
}

/** Pick a free primary handle; collisions get a platform suffix, then a number. Never merges. */
export async function uniquePrimaryHandle(tx: Tx, rawHandle: string, platform: string): Promise<string> {
  const base = normaliseHandle(rawHandle).replace(/[^a-z0-9._]/g, '').slice(0, 24) || 'user';
  const candidates = [base, `${base}_${platform}`.slice(0, 30)];
  for (let i = 2; i < 50; i++) candidates.push(`${base}${i}`.slice(0, 30));
  for (const c of candidates) {
    const taken = await tx.user.findUnique({ where: { primaryHandle: c }, select: { id: true } });
    if (!taken) return c;
  }
  return `${base}_${Date.now().toString(36)}`;
}

export async function createUserWithIdentity(tx: Tx, profile: IdentityProfile, opts: { country?: string | null; role?: Role } = {}): Promise<User> {
  const primaryHandle = await uniquePrimaryHandle(tx, profile.handle, profile.platform);
  const user = await tx.user.create({
    data: {
      primaryHandle,
      displayName: profile.displayName || profile.handle,
      avatarUrl: profile.avatarUrl,
      country: opts.country ?? null,
      role: opts.role ?? 'USER',
      identities: {
        create: {
          platform: profile.platform,
          platformUserId: profile.platformUserId,
          handle: profile.handle,
          handleNormalised: normaliseHandle(profile.handle),
          displayName: profile.displayName || profile.handle,
          avatarUrl: profile.avatarUrl,
          followerCount: profile.followerCount ?? null,
          verified: profile.verified ?? false,
          isPrimary: true,
          phoneHash: profile.phoneHash ?? null,
        },
      },
    },
  });
  await getOrCreateAccount(tx, 'USER', { userId: user.id });
  return user;
}

function identityUpdate(profile: IdentityProfile): Prisma.IdentityUpdateInput {
  return {
    handle: profile.handle,
    handleNormalised: normaliseHandle(profile.handle),
    displayName: profile.displayName || profile.handle,
    avatarUrl: profile.avatarUrl,
    followerCount: profile.followerCount ?? null,
    verified: profile.verified ?? false,
  };
}

/**
 * Sign in or link via a proven OAuth identity.
 *  - linkUserId set: attach the identity to that user (409 if another user owns it).
 *  - otherwise: existing identity → its user; new identity → a new user.
 */
export async function upsertOAuthIdentity(profile: IdentityProfile, opts: { linkUserId?: string | null; country?: string | null; ip?: string } = {}): Promise<{ user: User; created: boolean; linked: boolean }> {
  const result = await prisma.$transaction(async (tx) => {
    const existing = await tx.identity.findUnique({ where: { platform_platformUserId: { platform: profile.platform, platformUserId: profile.platformUserId } }, include: { user: true } });
    if (opts.linkUserId) {
      if (existing && existing.userId !== opts.linkUserId) throw conflict('identity_taken', 'That account is already linked to another Okxmoney user.');
      if (existing) {
        await tx.identity.update({ where: { id: existing.id }, data: identityUpdate(profile) });
        return { user: existing.user, created: false, linked: false };
      }
      const user = await tx.user.findUniqueOrThrow({ where: { id: opts.linkUserId } });
      await tx.identity.create({
        data: {
          userId: user.id,
          platform: profile.platform,
          platformUserId: profile.platformUserId,
          handle: profile.handle,
          handleNormalised: normaliseHandle(profile.handle),
          displayName: profile.displayName || profile.handle,
          avatarUrl: profile.avatarUrl,
          followerCount: profile.followerCount ?? null,
          verified: profile.verified ?? false,
          phoneHash: profile.phoneHash ?? null,
        },
      });
      return { user, created: false, linked: true };
    }
    if (existing) {
      if (existing.user.status === 'DELETED') throw forbidden('account_deleted', 'This account was deleted.');
      await tx.identity.update({ where: { id: existing.id }, data: identityUpdate(profile) });
      return { user: existing.user, created: false, linked: false };
    }
    assertCountryAllowed(opts.country);
    const user = await createUserWithIdentity(tx, profile, { country: opts.country });
    return { user, created: true, linked: false };
  });
  await audit({ actorId: result.user.id, action: result.linked ? 'identity.link' : result.created ? 'user.signup' : 'user.login', target: `${profile.platform}:${profile.platformUserId}`, ip: opts.ip });
  return result;
}

/** Paper-mode demo login: the seeded user, or a new user (Identity on X) with $500 of paper money. */
export async function demoLogin(rawHandle: string | undefined, opts: { ip?: string } = {}): Promise<{ user: User; created: boolean }> {
  if (!env.PAPER_MODE) throw forbidden('paper_mode_only', 'Demo login is only available in paper mode.');
  const handle = normaliseHandle(rawHandle || DEMO_DEFAULT_HANDLE);
  if (!/^[a-z0-9._]{2,30}$/.test(handle)) throw new AppError(400, 'validation_error', 'Pick a handle with letters, numbers, dots or underscores.');
  const platform: Platform = HANDLE_RULES.x.test(handle) ? 'x' : 'instagram';
  const byPrimary = await prisma.user.findUnique({ where: { primaryHandle: handle } });
  if (byPrimary && byPrimary.status !== 'DELETED') {
    await audit({ actorId: byPrimary.id, action: 'user.login.demo', ip: opts.ip });
    return { user: byPrimary, created: false };
  }
  const ident = await prisma.identity.findFirst({ where: { platform, handleNormalised: handle }, include: { user: true } });
  if (ident && ident.user.status !== 'DELETED') {
    await audit({ actorId: ident.userId, action: 'user.login.demo', ip: opts.ip });
    return { user: ident.user, created: false };
  }
  let profile: IdentityProfile = { platform, platformUserId: `demo-${platform}-${handle}`, handle, displayName: handle, avatarUrl: avatarFor(platform, handle), followerCount: null, verified: false };
  try {
    const { providers } = await import('../lib/providers');
    const resolver = providers.resolvers.find((r) => r.platform === platform);
    const found = resolver ? await resolver.resolve(handle) : null;
    if (found) profile = { ...profile, displayName: found.displayName, avatarUrl: found.avatarUrl ?? profile.avatarUrl, followerCount: found.followerCount ?? null };
  } catch {
    /* mock resolver unavailable: keep defaults */
  }
  const user = await prisma.$transaction(async (tx) => {
    const u = await createUserWithIdentity(tx, profile);
    await creditUserFrom(tx, { userId: u.id, amount: DEMO_STARTING_BALANCE, source: 'ONRAMP_CLEARING', type: 'DEMO_CREDIT', idempotencyKey: `demo-credit:${u.id}`, metadata: { reason: 'paper mode starting balance' } });
    return u;
  });
  await audit({ actorId: user.id, action: 'user.signup.demo', ip: opts.ip });
  return { user, created: true };
}

export function paymentAddress(primaryHandle: string): string {
  return `okxmoney.ink/@${primaryHandle}`;
}

export function tierInfo(tierId: string, kycLevel: string) {
  const t = getTier(tierId as TierId);
  return {
    id: t.id,
    name: t.name,
    feeDiscountBps: t.feeDiscountBps,
    monthlySendLimit: fromMicro(t.monthlySendLimit),
    monthlyCardLimit: fromMicro(t.monthlyCardLimit),
    minPayment: fromMicro(LIMITS.minPayment),
    maxPayment: fromMicro(kycLevel === 'FULL' ? LIMITS.maxPaymentVerified : LIMITS.maxPaymentUnverified),
  };
}

export function serializeIdentity(i: { id: string; platform: string; platformUserId: string; handle: string; displayName: string; avatarUrl: string | null; followerCount: number | null; verified: boolean; isPrimary: boolean; createdAt: Date }) {
  return {
    id: i.id,
    platform: i.platform,
    platformUserId: i.platform === 'whatsapp' ? null : i.platformUserId,
    handle: i.handle,
    displayName: i.displayName,
    avatarUrl: i.avatarUrl,
    followerCount: i.followerCount,
    verified: i.verified,
    isPrimary: i.isPrimary,
    createdAt: i.createdAt.toISOString(),
  };
}

export async function getMe(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { identities: { orderBy: { createdAt: 'asc' } } } });
  const balance = await getUserBalance(userId);
  const kycCase = await prisma.kycCase.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } });
  return {
    user: {
      id: user.id,
      primaryHandle: user.primaryHandle,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      email: user.email,
      country: user.country,
      role: user.role,
      status: user.status,
      kycLevel: user.kycLevel,
      tier: user.tier,
      notificationPrefs: user.notificationPrefs,
      contactsSyncOptIn: user.contactsSyncOptIn,
      paymentAddress: paymentAddress(user.primaryHandle),
      createdAt: user.createdAt.toISOString(),
    },
    identities: user.identities.map(serializeIdentity),
    balance: fromMicro(balance),
    kyc: { level: user.kycLevel, status: kycCase?.status ?? null, updatedAt: kycCase?.updatedAt.toISOString() ?? null },
    tier: tierInfo(user.tier, user.kycLevel),
    paperMode: env.PAPER_MODE,
    features: (await import('../lib/providers')).providers.features,
  };
}
