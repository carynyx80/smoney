/**
 * Redis when REDIS_URL is set, otherwise an in-memory shim (dev / tests only).
 * Only the small command surface we use is exposed so both implementations match.
 */
import { Redis as IORedis } from 'ioredis';
import { Queue } from 'bullmq';
import { env } from '../env';

export interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode?: 'EX', seconds?: number): Promise<unknown>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  del(...keys: string[]): Promise<number>;
  ttl(key: string): Promise<number>;
  publish(channel: string, message: string): Promise<number>;
}

export class MemoryRedis implements RedisLike {
  private store = new Map<string, { value: string; expiresAt: number | null }>();
  private subs = new Map<string, Set<(msg: string) => void>>();
  private live(key: string) {
    const e = this.store.get(key);
    if (!e) return undefined;
    if (e.expiresAt !== null && e.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return e;
  }
  async get(key: string) {
    return this.live(key)?.value ?? null;
  }
  async set(key: string, value: string, mode?: 'EX', seconds?: number) {
    this.store.set(key, { value, expiresAt: mode === 'EX' && seconds ? Date.now() + seconds * 1000 : null });
    return 'OK';
  }
  async incr(key: string) {
    const e = this.live(key);
    const n = (e ? Number(e.value) : 0) + 1;
    this.store.set(key, { value: String(n), expiresAt: e?.expiresAt ?? null });
    return n;
  }
  async expire(key: string, seconds: number) {
    const e = this.live(key);
    if (!e) return 0;
    e.expiresAt = Date.now() + seconds * 1000;
    return 1;
  }
  async del(...keys: string[]) {
    let n = 0;
    for (const k of keys) if (this.store.delete(k)) n++;
    return n;
  }
  async ttl(key: string) {
    const e = this.live(key);
    if (!e) return -2;
    if (e.expiresAt === null) return -1;
    return Math.ceil((e.expiresAt - Date.now()) / 1000);
  }
  async publish(channel: string, message: string) {
    const set = this.subs.get(channel);
    set?.forEach((fn) => fn(message));
    return set?.size ?? 0;
  }
  subscribe(channel: string, fn: (msg: string) => void) {
    if (!this.subs.has(channel)) this.subs.set(channel, new Set());
    this.subs.get(channel)!.add(fn);
  }
  clear() {
    this.store.clear();
  }
}

export const hasRedis = Boolean(env.REDIS_URL);

/** The raw ioredis client (null without REDIS_URL). Used by the rate-limit store and BullMQ. */
export const ioredis: IORedis | null = env.REDIS_URL
  ? new IORedis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true, lazyConnect: false })
  : null;

ioredis?.on('error', (err: Error) => {
  // Never crash on transient Redis errors; log without connection details.
  console.error('[redis] error:', err.message);
});

export const redis: RedisLike = (ioredis as unknown as RedisLike) ?? new MemoryRedis();

export interface QueueLike {
  add(name: string, data: unknown, opts?: Record<string, unknown>): Promise<unknown>;
}

const queues = new Map<string, QueueLike>();
/** BullMQ queue when Redis is configured, otherwise a no-op queue. */
export function getQueue(name: string): QueueLike {
  let q = queues.get(name);
  if (!q) {
    q = ioredis ? (new Queue(name, { connection: ioredis as never }) as unknown as QueueLike) : { add: async () => null };
    queues.set(name, q);
  }
  return q;
}

/** Fixed-window counter. Returns the count within the window. */
export async function hitCounter(key: string, windowSec: number, store: RedisLike = redis): Promise<number> {
  const n = await store.incr(key);
  if (n === 1) await store.expire(key, windowSec);
  return n;
}
