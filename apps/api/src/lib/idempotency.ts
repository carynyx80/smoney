/**
 * Idempotency-Key handling for money-moving routes.
 *  - missing header            → 400 idempotency_key_required
 *  - same key + same body      → the stored response is replayed (same status code)
 *  - same key + different body → 422 idempotency_mismatch
 *  - same key still running    → 409 idempotency_in_progress
 * A key is reserved before the handler runs so concurrent duplicates can never both execute.
 * Failed handlers release the key so the client can retry.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { prisma, type Prisma } from '@okxmoney/db';
import { AppError, isPrismaError } from './errors';
import { sha256, stableStringify } from './crypto';
import { toJsonSafe } from './json';

export interface IdemRecord { requestHash: string; statusCode: number; response: unknown }
export interface IdempotencyStore {
  /** Atomically reserve; returns null if reserved now, or the existing record. */
  reserve(scope: string, key: string, requestHash: string): Promise<IdemRecord | null>;
  complete(scope: string, key: string, statusCode: number, response: unknown): Promise<void>;
  release(scope: string, key: string): Promise<void>;
}

const IN_PROGRESS = 0;

export const prismaIdempotencyStore: IdempotencyStore = {
  async reserve(scope, key, requestHash) {
    try {
      await prisma.idempotencyRecord.create({ data: { scope, key, requestHash, statusCode: IN_PROGRESS, response: {} } });
      return null;
    } catch (err) {
      if (!isPrismaError(err, 'P2002')) throw err;
      const rec = await prisma.idempotencyRecord.findUnique({ where: { scope_key: { scope, key } } });
      if (!rec) throw new AppError(409, 'idempotency_in_progress', 'A request with this Idempotency-Key is still running.');
      return { requestHash: rec.requestHash, statusCode: rec.statusCode, response: rec.response };
    }
  },
  async complete(scope, key, statusCode, response) {
    await prisma.idempotencyRecord.update({ where: { scope_key: { scope, key } }, data: { statusCode, response: response as Prisma.InputJsonValue } });
  },
  async release(scope, key) {
    await prisma.idempotencyRecord.deleteMany({ where: { scope, key, statusCode: IN_PROGRESS } });
  },
};

export class MemoryIdempotencyStore implements IdempotencyStore {
  rows = new Map<string, IdemRecord>();
  async reserve(scope: string, key: string, requestHash: string) {
    const k = `${scope}\u0000${key}`;
    const ex = this.rows.get(k);
    if (ex) return ex;
    this.rows.set(k, { requestHash, statusCode: IN_PROGRESS, response: {} });
    return null;
  }
  async complete(scope: string, key: string, statusCode: number, response: unknown) {
    const k = `${scope}\u0000${key}`;
    const ex = this.rows.get(k);
    if (ex) this.rows.set(k, { ...ex, statusCode, response });
  }
  async release(scope: string, key: string) {
    const k = `${scope}\u0000${key}`;
    if (this.rows.get(k)?.statusCode === IN_PROGRESS) this.rows.delete(k);
  }
}

let store: IdempotencyStore = prismaIdempotencyStore;
export function setIdempotencyStore(s: IdempotencyStore) {
  store = s;
}

export function getIdempotencyKey(request: FastifyRequest): string | null {
  const raw = request.headers['idempotency-key'];
  const key = (Array.isArray(raw) ? raw[0] : raw)?.trim();
  return key ? key : null;
}

/**
 * Wrap a money-moving handler. `handler` returns the response body; `successStatus` is used for it.
 * The idempotency scope is namespaced per caller (user, plus API key mode) so keys never collide across users.
 */
export async function withIdempotency<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  scope: string,
  handler: (key: string) => Promise<T>,
  successStatus = 200,
): Promise<FastifyReply> {
  const key = getIdempotencyKey(request);
  if (!key) throw new AppError(400, 'idempotency_key_required', 'This request needs an Idempotency-Key header.');
  if (key.length > 255) throw new AppError(400, 'validation_error', 'Idempotency-Key is too long.');
  const owner = request.user?.id ?? `ip:${request.ip}`;
  const fullScope = `${scope}:${owner}:${request.ledgerMode ?? 'LIVE'}`;
  const requestHash = sha256(stableStringify({ body: request.body ?? null, params: request.params ?? null }));
  const existing = await store.reserve(fullScope, key, requestHash);
  if (existing) {
    if (existing.requestHash !== requestHash) throw new AppError(422, 'idempotency_mismatch', 'This Idempotency-Key was already used with a different request body.');
    if (existing.statusCode === IN_PROGRESS) throw new AppError(409, 'idempotency_in_progress', 'A request with this Idempotency-Key is still running.');
    reply.header('idempotent-replayed', 'true');
    return reply.code(existing.statusCode).send(existing.response);
  }
  let body: T;
  try {
    body = await handler(key);
  } catch (err) {
    await store.release(fullScope, key).catch(() => undefined);
    throw err;
  }
  const safe = toJsonSafe(body);
  await store.complete(fullScope, key, successStatus, safe);
  return reply.code(successStatus).send(safe);
}
