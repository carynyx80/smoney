/**
 * Request authentication.
 *  - `Authorization: Bearer sm_test_… | sm_live_…`  → API key (scopes; sm_test_ = SANDBOX ledger)
 *  - `Authorization: Bearer sma.…`                    → access token (app / WebSocket)
 *  - cookie `sm_at`                                   → app session (CSRF enforced on mutations)
 * Bearer-authenticated requests skip CSRF (no ambient credentials).
 */
import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { prisma, type KycLevel, type Role, type UserStatus } from '@okxmoney/db';
import type { ApiScope } from '@okxmoney/shared';
import { AppError, forbidden, unauthorized } from './errors';
import { safeEqual, sha256 } from './crypto';
import { COOKIE, verifyAccessToken } from './session';

export interface AuthUser {
  id: string;
  role: Role;
  primaryHandle: string;
  kycLevel: KycLevel;
  tier: string;
  status: UserStatus;
  country: string | null;
  displayName: string;
}
export interface AuthApiKey { id: string; scopes: string[]; mode: 'LIVE' | 'SANDBOX'; prefix: string }

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthUser;
    ledgerMode: 'LIVE' | 'SANDBOX';
    apiKey?: AuthApiKey;
    authMethod?: 'cookie' | 'bearer' | 'apikey';
    sessionId?: string;
    /** Raw request body (string) for signature verification on webhook routes. */
    rawBody?: string;
  }
}

const USER_SELECT = { id: true, role: true, primaryHandle: true, kycLevel: true, tier: true, status: true, country: true, displayName: true } as const;

export function isApiKeyToken(token: string): boolean {
  return token.startsWith('sm_test_') || token.startsWith('sm_live_');
}

function bearer(request: FastifyRequest): string | null {
  const h = request.headers.authorization;
  if (!h) return null;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1]!.trim() : null;
}

/** Resolve a user from an access token (shared by HTTP and WebSocket). */
export async function userFromAccessToken(token: string | null | undefined): Promise<{ user: AuthUser; sessionId: string } | null> {
  const claims = verifyAccessToken(token);
  if (!claims) return null;
  const session = await prisma.session.findUnique({ where: { id: claims.sid }, select: { revokedAt: true, expiresAt: true, userId: true, user: { select: USER_SELECT } } });
  if (!session || session.revokedAt || session.userId !== claims.sub) return null;
  if (session.user.status === 'DELETED') return null;
  return { user: session.user, sessionId: claims.sid };
}

const sandboxFunded = new Set<string>();

/** Global onRequest hook: identifies the caller (never rejects by itself, except bad API keys / CSRF). */
export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  request.ledgerMode = 'LIVE';
  const token = bearer(request);
  if (token && isApiKeyToken(token)) {
    const key = await prisma.apiKey.findUnique({ where: { keyHash: sha256(token) }, include: { user: { select: USER_SELECT } } });
    if (!key || key.revokedAt || key.user.status === 'DELETED') throw new AppError(401, 'invalid_api_key', 'Invalid or revoked API key.');
    const mode = key.mode;
    request.apiKey = { id: key.id, scopes: key.scopes, mode, prefix: key.prefix };
    request.user = key.user;
    request.authMethod = 'apikey';
    request.ledgerMode = mode;
    void prisma.apiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date(), usageCount: { increment: 1 } } }).catch(() => undefined);
    if (mode === 'SANDBOX' && !sandboxFunded.has(key.userId)) {
      const { ensureSandboxFunded } = await import('../services/sandbox');
      await ensureSandboxFunded(key.userId);
      sandboxFunded.add(key.userId);
    }
    return;
  }
  if (token) {
    const r = await userFromAccessToken(token);
    if (r) {
      request.user = r.user;
      request.sessionId = r.sessionId;
      request.authMethod = 'bearer';
      return;
    }
    // Invalid/expired bearer: fall through to the cookie session (a stale copy must not hide a valid cookie).
  }
  const cookieToken = request.cookies?.[COOKIE.access];
  const hasSessionCookie = Boolean(cookieToken || request.cookies?.[COOKIE.refresh]);
  if (hasSessionCookie) checkCsrf(request);
  if (cookieToken) {
    const r = await userFromAccessToken(cookieToken);
    if (r) {
      request.user = r.user;
      request.sessionId = r.sessionId;
      request.authMethod = 'cookie';
    }
  }
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Double-submit CSRF: cookie-authenticated mutations must echo sm_csrf in x-csrf-token. */
export function checkCsrf(request: FastifyRequest): void {
  if (SAFE_METHODS.has(request.method)) return;
  const cookie = request.cookies?.[COOKIE.csrf];
  const header = request.headers['x-csrf-token'];
  const h = Array.isArray(header) ? header[0] : header;
  if (!cookie || !h || !safeEqual(cookie, h)) throw new AppError(403, 'csrf_failed', 'Security check failed. Refresh the page and try again.');
}

export const requireUser: preHandlerHookHandler = async (request) => {
  if (!request.user) throw unauthorized();
};

export function requireRole(...roles: Role[]): preHandlerHookHandler {
  return async (request) => {
    if (!request.user) throw unauthorized();
    if (request.apiKey) throw forbidden('forbidden', 'API keys cannot use this endpoint.');
    if (!roles.includes(request.user.role)) throw forbidden();
  };
}

/** Pure scope check. Session users implicitly hold every scope. */
export function hasScope(apiKey: Pick<AuthApiKey, 'scopes'> | undefined, scope: ApiScope): boolean {
  if (!apiKey) return true;
  if (apiKey.scopes.includes(scope)) return true;
  // write scopes imply read
  if (scope === 'read' && apiKey.scopes.some((s) => s.endsWith(':write'))) return true;
  return false;
}

/**
 * Accepts an API key carrying `scope`, or a signed-in app session (sessions hold all scopes).
 * Use `requireApiKeyOnly` for endpoints that must be called with a key.
 */
export function requireApiKey(scope: ApiScope): preHandlerHookHandler {
  return async (request) => {
    if (!request.user) throw unauthorized('Missing or invalid credentials.');
    if (!hasScope(request.apiKey, scope)) throw new AppError(403, 'insufficient_scope', `This API key is missing the "${scope}" scope.`);
  };
}

export function requireApiKeyOnly(scope: ApiScope): preHandlerHookHandler {
  return async (request) => {
    if (!request.apiKey || !request.user) throw new AppError(401, 'invalid_api_key', 'An API key is required.');
    if (!hasScope(request.apiKey, scope)) throw new AppError(403, 'insufficient_scope', `This API key is missing the "${scope}" scope.`);
  };
}

/** Rejects API-key callers (app-only endpoints such as key management). */
export const requireSession: preHandlerHookHandler = async (request) => {
  if (!request.user) throw unauthorized();
  if (request.apiKey) throw forbidden('forbidden', 'API keys cannot use this endpoint.');
};

export function clientIp(request: FastifyRequest): string {
  return request.ip;
}
