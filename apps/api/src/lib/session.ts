/**
 * Sessions: a short-lived HMAC-signed access token (15 min) plus a rotating opaque refresh token
 * (30 days, only its sha256 is stored in Session). Cookies: sm_at (httpOnly), sm_rt (httpOnly),
 * sm_csrf (readable, double-submit CSRF token). No external JWT dependency.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@okxmoney/db';
import { env } from '../env';
import { hmacSha256, randomToken, safeEqual, sha256 } from './crypto';
import { unauthorized } from './errors';

export const ACCESS_TTL_SEC = 15 * 60;
export const REFRESH_TTL_SEC = 30 * 24 * 60 * 60;
export const COOKIE = { access: 'sm_at', refresh: 'sm_rt', csrf: 'sm_csrf' } as const;

export interface AccessClaims { sub: string; sid: string; exp: number; iat: number }

export function signAccessToken(claims: { sub: string; sid: string }, nowMs = Date.now(), ttlSec = ACCESS_TTL_SEC): string {
  const iat = Math.floor(nowMs / 1000);
  const payload = Buffer.from(JSON.stringify({ sub: claims.sub, sid: claims.sid, iat, exp: iat + ttlSec })).toString('base64url');
  return `sma.${payload}.${hmacSha256(env.SESSION_SECRET, `sma.${payload}`)}`;
}

export function verifyAccessToken(token: string | undefined | null, nowMs = Date.now()): AccessClaims | null {
  if (!token || !token.startsWith('sma.')) return null;
  const [, payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  if (!safeEqual(hmacSha256(env.SESSION_SECRET, `sma.${payload}`), sig)) return null;
  try {
    const c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AccessClaims;
    if (typeof c.sub !== 'string' || typeof c.sid !== 'string' || typeof c.exp !== 'number') return null;
    if (c.exp * 1000 <= nowMs) return null;
    return c;
  } catch {
    return null;
  }
}

function cookieBase() {
  return { path: '/', sameSite: 'lax' as const, secure: env.isProd, domain: env.COOKIE_DOMAIN || undefined };
}

const OAUTH_COOKIE = 'sm_oauth';

/** Ties a social login to the browser that started it, so nobody can finish a login or link begun by someone else. */
export function setOAuthCookie(reply: FastifyReply, state: string, maxAge: number) {
  reply.setCookie(OAUTH_COOKIE, state, { ...cookieBase(), httpOnly: true, maxAge });
}
export function takeOAuthCookie(request: FastifyRequest, reply: FastifyReply): string | null {
  const v = request.cookies?.[OAUTH_COOKIE] ?? null;
  reply.clearCookie(OAUTH_COOKIE, cookieBase());
  return v;
}

function setCookies(reply: FastifyReply, access: string, refresh: string) {
  reply.setCookie(COOKIE.access, access, { ...cookieBase(), httpOnly: true, maxAge: ACCESS_TTL_SEC });
  reply.setCookie(COOKIE.refresh, refresh, { ...cookieBase(), httpOnly: true, maxAge: REFRESH_TTL_SEC });
  reply.setCookie(COOKIE.csrf, randomToken(18), { ...cookieBase(), httpOnly: false, maxAge: REFRESH_TTL_SEC });
}

export function clearSessionCookies(reply: FastifyReply) {
  for (const name of Object.values(COOKIE)) reply.clearCookie(name, cookieBase());
}

/** Create a Session row and set cookies. Returns the access token (also handed to the client for the WebSocket). */
export async function issueSession(request: FastifyRequest, reply: FastifyReply, userId: string): Promise<{ accessToken: string; sessionId: string; expiresIn: number }> {
  const refresh = randomToken(32);
  const session = await prisma.session.create({
    data: {
      userId,
      refreshTokenHash: sha256(refresh),
      userAgent: String(request.headers['user-agent'] ?? '').slice(0, 200) || null,
      ip: request.ip ?? null,
      expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
    },
  });
  const accessToken = signAccessToken({ sub: userId, sid: session.id });
  setCookies(reply, accessToken, refresh);
  return { accessToken, sessionId: session.id, expiresIn: ACCESS_TTL_SEC };
}

/** Rotate the refresh token: the old one stops working immediately. */
export async function rotateSession(request: FastifyRequest, reply: FastifyReply, presented?: string): Promise<{ accessToken: string; userId: string; expiresIn: number }> {
  const token = presented ?? request.cookies?.[COOKIE.refresh];
  if (!token) throw unauthorized('Session expired. Sign in again.');
  const session = await prisma.session.findUnique({ where: { refreshTokenHash: sha256(token) } });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    clearSessionCookies(reply);
    throw unauthorized('Session expired. Sign in again.');
  }
  const next = randomToken(32);
  // Conditional update: if two refreshes race with the same token only one wins.
  const res = await prisma.session.updateMany({ where: { id: session.id, refreshTokenHash: session.refreshTokenHash, revokedAt: null }, data: { refreshTokenHash: sha256(next) } });
  if (res.count !== 1) throw unauthorized('Session expired. Sign in again.');
  const accessToken = signAccessToken({ sub: session.userId, sid: session.id });
  setCookies(reply, accessToken, next);
  return { accessToken, userId: session.userId, expiresIn: ACCESS_TTL_SEC };
}
