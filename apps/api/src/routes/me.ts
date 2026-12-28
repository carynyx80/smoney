import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma, type Platform, type Prisma } from '@okxmoney/db';
import { xLoginConfigured } from '@okxmoney/providers';
import { LINKABLE_PLATFORMS, normaliseHandle, normalisePhone } from '@okxmoney/shared';
import { env } from '../env';
import { audit } from '../lib/audit';
import { requireSession } from '../lib/auth';
import { hashPhone } from '../lib/crypto';
import { AppError, conflict, notFound } from '../lib/errors';
import { assertCountryAllowed, maskPhone, parse, RATE_LIMITS } from '../lib/http';
import { providerEnv } from '../lib/providers';
import { toJsonSafe } from '../lib/json';
import { clearSessionCookies } from '../lib/session';
import { getUserBalance } from '../services/ledger';
import { startOtp, verifyOtp } from '../services/otp';
import { avatarFor, getMe, serializeIdentity, upsertOAuthIdentity } from '../services/users';

const PatchMe = z.object({
  displayName: z.string().trim().min(1).max(60).optional(),
  avatarUrl: z.string().url().max(500).nullable().optional(),
  email: z.string().email().max(200).nullable().optional(),
  country: z.string().regex(/^[A-Za-z]{2}$/).nullable().optional(),
  notificationPrefs: z.object({ push: z.boolean(), email: z.boolean(), inApp: z.boolean() }).partial().optional(),
  contactsSyncOptIn: z.boolean().optional(),
});

export async function meRoutes(app: FastifyInstance) {
  app.get('/v1/me', { preHandler: [requireSession] }, async (request) => getMe(request.user!.id));

  app.patch('/v1/me', { preHandler: [requireSession] }, async (request) => {
    const body = parse(PatchMe, request.body);
    const before = await prisma.user.findUniqueOrThrow({ where: { id: request.user!.id } });
    if (body.country) assertCountryAllowed(body.country);
    const data: Prisma.UserUpdateInput = {};
    if (body.displayName !== undefined) data.displayName = body.displayName;
    if (body.avatarUrl !== undefined) data.avatarUrl = body.avatarUrl;
    if (body.email !== undefined) data.email = body.email;
    if (body.country !== undefined) data.country = body.country ? body.country.toUpperCase() : null;
    if (body.contactsSyncOptIn !== undefined) data.contactsSyncOptIn = body.contactsSyncOptIn;
    if (body.notificationPrefs) data.notificationPrefs = { ...((before.notificationPrefs as object) ?? {}), ...body.notificationPrefs } as Prisma.InputJsonValue;
    await prisma.user.update({ where: { id: before.id }, data });
    await audit({ actorId: before.id, action: 'settings.update', target: before.id, before: { displayName: before.displayName, country: before.country, notificationPrefs: before.notificationPrefs }, after: body, ip: request.ip });
    return getMe(before.id);
  });

  app.get('/v1/me/sessions', { preHandler: [requireSession] }, async (request) => {
    const rows = await prisma.session.findMany({ where: { userId: request.user!.id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' } });
    return { items: rows.map((s) => ({ id: s.id, userAgent: s.userAgent, ip: s.ip, createdAt: s.createdAt.toISOString(), expiresAt: s.expiresAt.toISOString(), current: s.id === request.sessionId })) };
  });

  app.delete('/v1/me/sessions/:id', { preHandler: [requireSession] }, async (request) => {
    const { id } = parse(z.object({ id: z.string() }), request.params);
    const res = await prisma.session.updateMany({ where: { id, userId: request.user!.id, revokedAt: null }, data: { revokedAt: new Date() } });
    if (!res.count) throw notFound('Session');
    return { ok: true };
  });

  app.delete('/v1/me', { preHandler: [requireSession] }, async (request, reply) => {
    const userId = request.user!.id;
    const [live, pending] = await Promise.all([getUserBalance(userId), prisma.escrow.count({ where: { senderId: userId, status: 'PENDING' } })]);
    if (live > 0n) throw new AppError(400, 'balance_not_empty', 'Cash out or send your balance before deleting your account.');
    if (pending > 0) throw new AppError(400, 'pending_payments', 'Cancel your unclaimed payments before deleting your account.');
    await prisma.$transaction([
      prisma.identity.deleteMany({ where: { userId } }),
      prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
      prisma.apiKey.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } }),
      prisma.webhook.updateMany({ where: { userId }, data: { active: false } }),
      prisma.user.update({ where: { id: userId }, data: { status: 'DELETED', deletedAt: new Date(), primaryHandle: `deleted_${userId}`, displayName: 'Deleted user', avatarUrl: null, email: null } }),
    ]);
    await audit({ actorId: userId, action: 'user.delete', target: userId, ip: request.ip });
    clearSessionCookies(reply);
    return { ok: true };
  });

  app.get('/v1/me/export', { preHandler: [requireSession] }, async (request, reply) => {
    const userId = request.user!.id;
    const [user, identities, sent, received, requests, notifications, sessions, accounts] = await Promise.all([
      prisma.user.findUniqueOrThrow({ where: { id: userId } }),
      prisma.identity.findMany({ where: { userId } }),
      prisma.payment.findMany({ where: { senderId: userId } }),
      prisma.payment.findMany({ where: { recipientId: userId } }),
      prisma.moneyRequest.findMany({ where: { OR: [{ requesterId: userId }, { payerId: userId }] } }),
      prisma.notification.findMany({ where: { userId } }),
      prisma.session.findMany({ where: { userId }, select: { id: true, userAgent: true, ip: true, createdAt: true, expiresAt: true, revokedAt: true } }),
      prisma.ledgerAccount.findMany({ where: { userId }, include: { entries: { orderBy: { createdAt: 'asc' } } } }),
    ]);
    await audit({ actorId: userId, action: 'user.export', ip: request.ip });
    reply.header('content-disposition', `attachment; filename="okxmoney-export-${user.primaryHandle}.json"`);
    return toJsonSafe({ exportedAt: new Date().toISOString(), user, identities: identities.map((i) => ({ ...i, phoneHash: undefined })), paymentsSent: sent, paymentsReceived: received, requests, notifications, sessions, balances: accounts });
  });

  // ---- identities ----
  app.post('/v1/me/identities/:platform/link', { preHandler: [requireSession] }, async (request) => {
    const { platform } = parse(z.object({ platform: z.enum(LINKABLE_PLATFORMS) }), request.params);
    if (!env.PAPER_MODE || (platform === 'x' && xLoginConfigured(providerEnv))) {
      return { redirectUrl: `${env.WEB_URL.replace(/\/$/, '')}/sm-api/v1/auth/${platform}/start?link=1&redirect=${encodeURIComponent('/app/settings')}` };
    }
    // Paper mode: instant mock link (stands in for completing that platform's OAuth).
    const body = parse(z.object({ handle: z.string().max(60).optional() }), request.body);
    const handle = normaliseHandle(body.handle || request.user!.primaryHandle);
    let profile = { platform: platform as Platform, platformUserId: `mock-${platform}-${handle}`, handle, displayName: request.user!.displayName, avatarUrl: avatarFor(platform, handle), followerCount: null as number | null, verified: false };
    try {
      const { providers } = await import('../lib/providers');
      const p = await providers.resolvers.find((r) => r.platform === platform)?.resolve(handle);
      if (p) profile = { ...profile, displayName: p.displayName, avatarUrl: p.avatarUrl ?? profile.avatarUrl, followerCount: p.followerCount ?? null, platformUserId: p.platformUserId ?? profile.platformUserId };
    } catch {
      /* keep defaults */
    }
    await upsertOAuthIdentity(profile, { linkUserId: request.user!.id, ip: request.ip });
    return getMe(request.user!.id);
  });

  app.delete('/v1/me/identities/:id', { preHandler: [requireSession] }, async (request) => {
    const { id } = parse(z.object({ id: z.string() }), request.params);
    const userId = request.user!.id;
    await prisma.$transaction(async (tx) => {
      const all = await tx.identity.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } });
      const target = all.find((i) => i.id === id);
      if (!target) throw notFound('Linked account');
      if (all.length <= 1) throw new AppError(400, 'last_identity', 'You need at least one linked account to sign in.');
      await tx.identity.delete({ where: { id } });
      if (target.isPrimary) {
        const next = all.find((i) => i.id !== id && i.platform !== 'whatsapp') ?? all.find((i) => i.id !== id)!;
        await tx.identity.update({ where: { id: next.id }, data: { isPrimary: true } });
      }
    });
    await audit({ actorId: userId, action: 'identity.unlink', target: id, ip: request.ip });
    return getMe(userId);
  });

  // ---- WhatsApp number (OTP) ----
  app.post('/v1/me/whatsapp/start', { preHandler: [requireSession], config: { rateLimit: RATE_LIMITS.otp } }, async (request) => {
    const body = parse(z.object({ phone: z.string().min(6).max(30) }), request.body);
    return startOtp(body.phone, 'link');
  });

  app.post('/v1/me/whatsapp/verify', { preHandler: [requireSession], config: { rateLimit: RATE_LIMITS.otp } }, async (request) => {
    const body = parse(z.object({ phone: z.string().min(6).max(30), code: z.string() }), request.body);
    const phone = normalisePhone(body.phone);
    if (!phone) throw new AppError(400, 'validation_error', 'Enter a phone number with country code.');
    const phoneHash = hashPhone(phone);
    await verifyOtp({ phoneHash, purpose: 'link' }, body.code.trim());
    const userId = request.user!.id;
    await linkWhatsapp(userId, phone, phoneHash);
    await audit({ actorId: userId, action: 'identity.link', target: 'whatsapp', ip: request.ip });
    return getMe(userId);
  });
}

/** Attach a verified phone as a `whatsapp` identity (platformUserId = phone hash; phone never stored). */
export async function linkWhatsapp(userId: string, phone: string | null, phoneHash: string) {
  const existing = await prisma.identity.findUnique({ where: { platform_platformUserId: { platform: 'whatsapp', platformUserId: phoneHash } } });
  if (existing && existing.userId !== userId) throw conflict('identity_taken', 'That number is already linked to another Okxmoney account.');
  if (existing) return existing;
  const ident = await prisma.identity.create({
    data: { userId, platform: 'whatsapp', platformUserId: phoneHash, handle: phone ? maskPhone(phone) : 'WhatsApp number', handleNormalised: phoneHash, displayName: phone ? maskPhone(phone) : 'WhatsApp number', phoneHash, verified: true },
  });
  return serializeIdentity(ident);
}
