import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import { ZodError } from 'zod';
import { env } from './env';
import { authenticate } from './lib/auth';
import { AppError, isPrismaError } from './lib/errors';
import { API_KEY_PER_MINUTE, DEFAULT_PER_MINUTE } from './lib/http';
import { safeStringify } from './lib/json';
import { ioredis } from './lib/redis';
import { authRoutes } from './routes/auth';
import { developerRoutes } from './routes/developer';
import { meRoutes } from './routes/me';
import { moneyRoutes } from './routes/money';
import { systemRoutes } from './routes/system';
import { registerRailsRoutes } from './routes/rails/index';
import { registerBetaRoutes } from './routes/beta';
import { registerAdminRoutes } from './routes/admin/index';

export function loggerOptions(): FastifyServerOptions['logger'] {
  if (env.NODE_ENV === 'test') return false;
  return {
    level: env.LOG_LEVEL,
    // No PII / secrets in logs: drop auth headers, cookies and query strings (tokens, redirects).
    redact: { paths: ['req.headers.authorization', 'req.headers.cookie', 'req.headers["x-csrf-token"]', 'res.headers["set-cookie"]'], remove: true },
    serializers: {
      req(req: { id: string; method: string; url: string }) {
        return { id: req.id, method: req.method, path: String(req.url).split('?')[0] };
      },
      res(res: { statusCode: number }) {
        return { statusCode: res.statusCode };
      },
    },
  };
}

function errorBody(code: string, message: string) {
  return { error: { code, message } };
}

export async function buildServer(opts: { logger?: FastifyServerOptions['logger'] } = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger: opts.logger ?? loggerOptions(),
    trustProxy: true,
    bodyLimit: 1024 * 1024,
    requestIdHeader: 'x-request-id',
    genReqId: (req) => {
      const h = req.headers['x-request-id'];
      const v = Array.isArray(h) ? h[0] : h;
      return v && /^[A-Za-z0-9._-]{8,64}$/.test(v) ? v : randomUUID();
    },
  });

  app.decorateRequest('user', undefined);
  app.decorateRequest('apiKey', undefined);
  app.decorateRequest('authMethod', undefined);
  app.decorateRequest('sessionId', undefined);
  app.decorateRequest('rawBody', undefined);
  app.decorateRequest('ledgerMode', 'LIVE');

  // BigInt-safe JSON everywhere.
  app.setReplySerializer((payload) => safeStringify(payload));

  // JSON parser that keeps the raw body (webhook signature checks) and tolerates empty bodies.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    const raw = typeof body === 'string' ? body : body.toString('utf8');
    request.rawBody = raw;
    if (!raw.trim()) return done(null, undefined);
    try {
      done(null, JSON.parse(raw));
    } catch {
      done(new AppError(400, 'invalid_json', 'Request body is not valid JSON.'), undefined);
    }
  });
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (request, body, done) => {
    const raw = typeof body === 'string' ? body : body.toString('utf8');
    request.rawBody = raw;
    done(null, Object.fromEntries(new URLSearchParams(raw)));
  });

  await app.register(cookie);
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true); // server-to-server (API keys), curl
      cb(null, env.corsOrigins.includes(origin.replace(/\/$/, '')));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['content-type', 'authorization', 'idempotency-key', 'x-csrf-token', 'x-request-id'],
    exposedHeaders: ['x-request-id', 'retry-after', 'idempotent-replayed', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'],
    maxAge: 600,
  });
  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }, crossOriginResourcePolicy: { policy: 'cross-origin' } });

  // Identify the caller before rate limiting (route-level hooks run after this app-level hook).
  app.addHook('onRequest', authenticate);

  await app.register(rateLimit, {
    global: true,
    max: (request) => (request.apiKey ? API_KEY_PER_MINUTE : DEFAULT_PER_MINUTE),
    timeWindow: '1 minute',
    keyGenerator: (request) => (request.apiKey ? `key:${request.apiKey.id}` : request.user ? `user:${request.user.id}` : `ip:${request.ip}`),
    ...(ioredis ? { redis: ioredis } : {}),
    nameSpace: 'sm-rl:',
    skipOnError: true,
    errorResponseBuilder: (_request, ctx) => ({ statusCode: 429, code: 'rate_limited', message: `Too many requests. Try again in ${Math.max(1, Math.ceil(ctx.ttl / 1000))} seconds.` }),
  });
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } });

  app.addHook('onSend', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  app.setErrorHandler((err: FastifyError | AppError | ZodError | Error, request, reply) => {
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const where = first?.path?.length ? `${first.path.join('.')}: ` : '';
      return reply.code(400).send(errorBody('validation_error', `${where}${first?.message ?? 'Invalid request'}`));
    }
    if (err instanceof AppError) return reply.code(err.status).send(errorBody(err.code, err.message));
    const providerCode = (err as { code?: unknown }).code;
    if (providerCode === 'feature_unavailable' || providerCode === 'no_provider_available' || providerCode === 'provider_not_configured' || providerCode === 'provider_disabled') {
      request.log.warn({ code: providerCode, msg: err.message }, 'feature unavailable');
      const message = providerCode === 'feature_unavailable' ? err.message : 'This is not available yet.';
      return reply.code(503).send(errorBody('feature_unavailable', message));
    }
    const anyErr = err as FastifyError & { statusCode?: number; code?: string };
    if (anyErr.statusCode === 429) return reply.code(429).send(errorBody('rate_limited', anyErr.message || 'Too many requests.'));
    if ((anyErr as FastifyError).validation) return reply.code(400).send(errorBody('validation_error', anyErr.message));
    if (isPrismaError(err, 'P2002')) return reply.code(409).send(errorBody('conflict', 'That already exists.'));
    if (isPrismaError(err, 'P2025')) return reply.code(404).send(errorBody('not_found', 'Not found.'));
    if (anyErr.statusCode && anyErr.statusCode >= 400 && anyErr.statusCode < 500) {
      const code = anyErr.statusCode === 413 ? 'payload_too_large' : anyErr.statusCode === 415 ? 'unsupported_media_type' : anyErr.statusCode === 404 ? 'not_found' : 'bad_request';
      return reply.code(anyErr.statusCode).send(errorBody(code, anyErr.message));
    }
    request.log.error({ err: { message: err.message, stack: err.stack, code: anyErr.code } }, 'unhandled error');
    return reply.code(500).send(errorBody('internal_error', 'Something went wrong. Try again.'));
  });

  app.setNotFoundHandler((request, reply) => reply.code(404).send(errorBody('not_found', `No route for ${request.method} ${request.url.split('?')[0]}`)));

  await app.register(systemRoutes);
  await app.register(authRoutes);
  await app.register(meRoutes);
  await app.register(moneyRoutes);
  await app.register(developerRoutes);
  await registerRailsRoutes(app);
  await registerBetaRoutes(app);
  await registerAdminRoutes(app);

  return app;
}
