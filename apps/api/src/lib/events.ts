/**
 * Side effects after money moves: in-app notifications, realtime pushes over WebSocket,
 * and outgoing webhook deliveries. Call these AFTER the DB transaction commits.
 */
import type { WebSocket } from 'ws';
import { prisma, type LedgerMode, type Prisma } from '@okxmoney/db';
import { fromMicro, type NotificationType, type RealtimeMessage, type WebhookEventType } from '@okxmoney/shared';
import { env } from '../env';
import { hasRedis, ioredis, redis } from './redis';
import { randomToken } from './crypto';
import { toJsonSafe } from './json';

// ---------------- Realtime hub ----------------
const sockets = new Map<string, Set<WebSocket>>();
const CHANNEL = 'sm:realtime';

export function registerSocket(userId: string, socket: WebSocket): () => void {
  if (!sockets.has(userId)) sockets.set(userId, new Set());
  sockets.get(userId)!.add(socket);
  return () => {
    const set = sockets.get(userId);
    set?.delete(socket);
    if (set && set.size === 0) sockets.delete(userId);
  };
}

export function connectedSocketCount(): number {
  let n = 0;
  sockets.forEach((s) => (n += s.size));
  return n;
}

function deliverLocal(userId: string, msg: RealtimeMessage) {
  const set = sockets.get(userId);
  if (!set) return;
  const data = JSON.stringify(msg, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  for (const s of set) {
    try {
      if (s.readyState === 1) s.send(data);
    } catch {
      /* ignore broken sockets */
    }
  }
}

/** With Redis, messages fan out through pub/sub so the worker and every API instance can push. */
export async function pushRealtime(userId: string, msg: RealtimeMessage): Promise<void> {
  if (hasRedis) {
    try {
      await redis.publish(CHANNEL, JSON.stringify({ userId, msg }, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
      return;
    } catch {
      /* fall through to local */
    }
  }
  deliverLocal(userId, msg);
}

let subscribed = false;
/** Called once by the API server to receive realtime messages published by other processes. */
export async function startRealtimeSubscriber(): Promise<void> {
  if (!ioredis || subscribed) return;
  subscribed = true;
  const sub = ioredis.duplicate();
  sub.on('error', () => undefined);
  await sub.subscribe(CHANNEL);
  sub.on('message', (_channel: string, raw: string) => {
    try {
      const { userId, msg } = JSON.parse(raw) as { userId: string; msg: RealtimeMessage };
      deliverLocal(userId, msg);
    } catch {
      /* ignore */
    }
  });
}

/** Push the user's current balance (call after every money movement). */
export async function pushBalance(userId: string, mode: LedgerMode = 'LIVE'): Promise<void> {
  if (mode !== 'LIVE') return;
  try {
    const acct = await prisma.ledgerAccount.findFirst({ where: { type: 'USER', mode, userId }, select: { balance: true } });
    await pushRealtime(userId, { type: 'balance', balance: fromMicro(acct?.balance ?? 0n) });
  } catch {
    /* best effort */
  }
}

// ---------------- Notifications ----------------
export async function notify(userId: string, type: NotificationType, title: string, body: string, data?: object): Promise<void> {
  try {
    const n = await prisma.notification.create({
      data: { userId, type, title, body, data: data === undefined ? undefined : (toJsonSafe(data) as Prisma.InputJsonValue) },
    });
    await pushRealtime(userId, { type: 'notification', notification: { id: n.id, type, title, body, data: n.data, readAt: null, createdAt: n.createdAt.toISOString() } });
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { notificationPrefs: true } });
    const prefs = (user?.notificationPrefs ?? {}) as { push?: boolean };
    if (prefs.push !== false) {
      const { providers } = await import('./providers');
      await providers.push.send(userId, title, body).catch(() => undefined);
    }
  } catch (err) {
    console.error('[notify] failed', type, (err as Error).message);
  }
}

// ---------------- Webhooks ----------------
/**
 * Create a WebhookDelivery row per matching endpoint of `userId` and enqueue delivery.
 * Payload: `{ id, type, created_at, data }` (signed at send time).
 */
export async function emitWebhookEvent(userId: string, type: WebhookEventType, data: object, mode: LedgerMode = 'LIVE'): Promise<number> {
  try {
    const hooks = await prisma.webhook.findMany({ where: { userId, mode, active: true, events: { has: type } }, select: { id: true } });
    if (!hooks.length) return 0;
    const eventId = `evt_${randomToken(12)}`;
    const payload = toJsonSafe({ id: eventId, type, created_at: new Date().toISOString(), livemode: mode === 'LIVE', data }) as Prisma.InputJsonValue;
    await prisma.webhookDelivery.createMany({
      data: hooks.map((h) => ({ webhookId: h.id, eventId, eventType: type, payload, status: 'PENDING' as const, nextAttemptAt: new Date() })),
    });
    scheduleDelivery();
    return hooks.length;
  } catch (err) {
    console.error('[webhooks] emit failed', type, (err as Error).message);
    return 0;
  }
}

let kickTimer: NodeJS.Timeout | null = null;
/** With Redis the worker delivers (we nudge its queue); without it the API delivers in-process. */
function scheduleDelivery() {
  if (env.NODE_ENV === 'test') return;
  if (hasRedis) {
    void import('./redis').then(({ getQueue }) => getQueue('webhooks').add('deliver', {}, { removeOnComplete: true, removeOnFail: true })).catch(() => undefined);
    return;
  }
  if (kickTimer) return;
  kickTimer = setTimeout(() => {
    kickTimer = null;
    void import('../services/webhooks').then((m) => m.deliverPendingWebhooks()).catch(() => undefined);
  }, 250);
}
