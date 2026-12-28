import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { prisma, type Platform } from '@okxmoney/db';
import { LINKABLE_PLATFORMS } from '@okxmoney/shared';
import { env } from '../env';
import { isInvited } from '../lib/access';
import { audit } from '../lib/audit';
import { requireSession, requireUser } from '../lib/auth';
import { pkceChallenge, randomToken, safeEqual, sha256 } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { parse, RATE_LIMITS, requestCountry } from '../lib/http';
import { providers } from '../lib/providers';
import { ACCESS_TTL_SEC, clearSessionCookies, COOKIE, issueSession, rotateSession, setOAuthCookie, signAccessToken, takeOAuthCookie } from '../lib/session';
import { grantBetaCredit } from '../services/beta';
import { demoLogin, getMe, upsertOAuthIdentity } from '../services/users';

const PlatformParam = z.object({ platform: z.enum(LINKABLE_PLATFORMS) });
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

/** Strict redirect allow-list: same-site relative paths, or absolute URLs on an allowed origin. */
export function safeRedirectPath(raw: string | undefined | null, allowedOrigins: string[] = env.corsOrigins): string {
  if (!raw) return '/app';
  if (raw.startsWith('/') && !raw.startsWith('//') && !raw.startsWith('/\\') && !/[\r\n]/.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (allowedOrigins.includes(u.origin)) return `${u.pathname}${u.search}${u.hash}` || '/app';
  } catch {
    /* fall through */
  }
  return '/app';
}

function webUrl(path: string) {
  return `${env.WEB_URL.replace(/\/$/, '')}${path}`;
}

function callbackUri(platform: string) {
  return `${env.OAUTH_REDIRECT_BASE.replace(/\/$/, '')}/v1/auth/${platform}/callback`;
}

export async function authRoutes(app: FastifyInstance) {
  app.get('/v1/auth/:platform/start', { config: { rateLimit: RATE_LIMITS.auth } }, async (request, reply) => {
    const { platform } = parse(PlatformParam, request.params);
    const q = parse(z.object({ redirect: z.string().max(500).optional(), link: z.string().optional() }), request.query);
    const linking = q.link === '1' || q.link === 'true';
    if (linking && !request.user) throw new AppError(401, 'unauthorized', 'Sign in before linking another account.');
    if (!(providers.features.signIn as string[]).includes(platform)) {
      return reply.redirect(webUrl(`${linking ? '/app/settings' : '/signin'}?error=${encodeURIComponent(`${platform}_unavailable`)}`), 302);
    }
    const state = randomToken(24);
    const codeVerifier = randomToken(48);
    await prisma.oAuthState.create({
      data: { state, codeVerifier, platform: platform as Platform, redirectTo: safeRedirectPath(q.redirect ?? (linking ? '/app/settings' : '/app')), linkUserId: linking ? request.user!.id : null, expiresAt: new Date(Date.now() + OAUTH_STATE_TTL_MS) },
    });
    setOAuthCookie(reply, state, OAUTH_STATE_TTL_MS / 1000);
    const url = providers.oauth[platform].getAuthorizeUrl({ state, codeChallenge: pkceChallenge(codeVerifier), redirectUri: callbackUri(platform) });
    return reply.redirect(url, 302);
  });

  app.get('/v1/auth/:platform/callback', { config: { rateLimit: RATE_LIMITS.auth } }, async (request, reply) => {
    const { platform } = parse(PlatformParam, request.params);
    const q = request.query as Record<string, string | undefined>;
    const fail = (code: string) => reply.redirect(webUrl(`/signin?error=${encodeURIComponent(code)}`), 302);
    const startedHere = takeOAuthCookie(request, reply);
    if (q.error) return fail('cancelled');
    if (!q.code || !q.state) return fail('invalid_request');
    if (!startedHere || !safeEqual(startedHere, q.state)) return fail('different_browser');
    const st = await prisma.oAuthState.findUnique({ where: { state: q.state } });
    // single use: whoever deletes it first wins
    const del = await prisma.oAuthState.deleteMany({ where: { state: q.state } });
    if (!st || del.count !== 1 || st.platform !== platform || st.expiresAt <= new Date()) return fail('expired');
    let profile;
    try {
      profile = await providers.oauth[platform].exchangeCode({ code: q.code, codeVerifier: st.codeVerifier, redirectUri: callbackUri(platform) });
    } catch (err) {
      request.log.warn({ platform, err: (err as Error).message }, 'oauth exchange failed');
      return fail('oauth_failed');
    }
    if (!isInvited(env, platform, profile.handle)) return fail('not_invited');
    try {
      const { user } = await upsertOAuthIdentity(
        { platform: platform as Platform, platformUserId: profile.platformUserId, handle: profile.handle, displayName: profile.displayName, avatarUrl: profile.avatarUrl, followerCount: profile.followerCount, verified: profile.verified },
        { linkUserId: st.linkUserId, country: requestCountry(request), ip: request.ip },
      );
      if (!st.linkUserId && env.PAPER_MODE) await grantBetaCredit(user.id);
      if (!st.linkUserId) await issueSession(request, reply, user.id);
    } catch (err) {
      if (err instanceof AppError) return fail(err.code);
      throw err;
    }
    return reply.redirect(webUrl(st.redirectTo ?? '/app'), 302);
  });

  app.post('/v1/auth/demo', { config: { rateLimit: RATE_LIMITS.auth } }, async (request, reply) => {
    // Logs in as any handle with no secret: only for local testing, never on a public beta.
    if (!providers.features.demoLogin) throw new AppError(404, 'not_found', 'Not found.');
    const body = parse(z.object({ handle: z.string().max(40).optional() }), request.body);
    const { user } = await demoLogin(body.handle, { ip: request.ip });
    if (user.status === 'FROZEN') throw new AppError(403, 'account_frozen', 'This account is frozen.');
    const s = await issueSession(request, reply, user.id);
    const me = await getMe(user.id);
    return { user: me.user, accessToken: s.accessToken, expiresIn: s.expiresIn };
  });

  app.post('/v1/auth/refresh', { config: { rateLimit: RATE_LIMITS.auth } }, async (request, reply) => {
    const body = parse(z.object({ refreshToken: z.string().optional() }), request.body);
    const r = await rotateSession(request, reply, body.refreshToken);
    return { accessToken: r.accessToken, expiresIn: r.expiresIn };
  });

  /** Short-lived token for the WebSocket handshake, without rotating the refresh token. */
  app.get('/v1/auth/ws-token', { preHandler: requireSession }, async (request) => {
    return { token: signAccessToken({ sub: request.user!.id, sid: request.sessionId! }), expiresIn: ACCESS_TTL_SEC };
  });

  app.post('/v1/auth/logout', async (request, reply) => {
    const rt = request.cookies?.[COOKIE.refresh];
    if (request.sessionId) await prisma.session.updateMany({ where: { id: request.sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
    else if (rt) await prisma.session.updateMany({ where: { refreshTokenHash: sha256(rt), revokedAt: null }, data: { revokedAt: new Date() } });
    clearSessionCookies(reply);
    if (request.user) await audit({ actorId: request.user.id, action: 'user.logout', ip: request.ip });
    return { ok: true };
  });

  app.post('/v1/auth/logout-all', { preHandler: [requireUser] }, async (request, reply) => {
    const res = await prisma.session.updateMany({ where: { userId: request.user!.id, revokedAt: null }, data: { revokedAt: new Date() } });
    clearSessionCookies(reply);
    await audit({ actorId: request.user!.id, action: 'user.logout_all', after: { sessions: res.count }, ip: request.ip });
    return { ok: true, revoked: res.count };
  });
}
