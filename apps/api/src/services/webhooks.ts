/**
 * Outgoing webhooks. Each delivery is signed with `Okxmoney-Signature: t=<unix>,v1=<hmac(t.body)>`,
 * must get a 2xx within 10 seconds, and retries with exponential backoff for about a day.
 */
import { prisma, type LedgerMode, type Prisma, type WebhookDelivery } from '@okxmoney/db';
import { WEBHOOK_EVENTS, type WebhookEventType } from '@okxmoney/shared';
import { env } from '../env';
import { audit } from '../lib/audit';
import { AppError, notFound } from '../lib/errors';
import { decrypt, encrypt, randomToken, signWebhook } from '../lib/crypto';
import { safeStringify, toJsonSafe } from '../lib/json';

/** Delay before attempt n+1 (after n failures). Sum ≈ 23.6 hours. */
export const RETRY_SCHEDULE_SEC = [60, 5 * 60, 30 * 60, 2 * 60 * 60, 6 * 60 * 60, 15 * 60 * 60];
export const MAX_ATTEMPTS = RETRY_SCHEDULE_SEC.length + 1;
export const DELIVERY_TIMEOUT_MS = 10_000;

export function nextAttemptDelaySec(failures: number): number | null {
  return failures >= 1 && failures <= RETRY_SCHEDULE_SEC.length ? RETRY_SCHEDULE_SEC[failures - 1]! : null;
}

export function validateWebhookUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new AppError(400, 'validation_error', 'Enter a valid URL.');
  }
  if (env.isProd && !env.PAPER_MODE) {
    if (u.protocol !== 'https:') throw new AppError(400, 'validation_error', 'Webhook URLs must use https.');
    const h = u.hostname;
    if (h === 'localhost' || /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || h.endsWith('.internal') || h === '[::1]') throw new AppError(400, 'validation_error', 'Webhook URLs must be public.');
  } else if (!['http:', 'https:'].includes(u.protocol)) throw new AppError(400, 'validation_error', 'Webhook URLs must use http or https.');
  return u.toString();
}

export function serializeWebhook(w: { id: string; url: string; events: string[]; mode: LedgerMode; active: boolean; createdAt: Date }) {
  return { id: w.id, url: w.url, events: w.events, mode: w.mode === 'SANDBOX' ? 'test' : 'live', active: w.active, createdAt: w.createdAt.toISOString() };
}

export function serializeDelivery(d: WebhookDelivery) {
  return { id: d.id, webhookId: d.webhookId, eventId: d.eventId, eventType: d.eventType, status: d.status.toLowerCase(), attempts: d.attempts, responseCode: d.responseCode, lastError: d.lastError, nextAttemptAt: d.nextAttemptAt?.toISOString() ?? null, createdAt: d.createdAt.toISOString(), updatedAt: d.updatedAt.toISOString(), payload: d.payload };
}

export async function createWebhook(userId: string, input: { url: string; events: WebhookEventType[]; mode: LedgerMode }, ip?: string) {
  const url = validateWebhookUrl(input.url);
  const count = await prisma.webhook.count({ where: { userId, active: true } });
  if (count >= 10) throw new AppError(400, 'limit_reached', 'You can have up to 10 webhook endpoints.');
  const secret = `whsec_${randomToken(24)}`;
  const w = await prisma.webhook.create({ data: { userId, url, events: input.events, mode: input.mode, secretEnc: encrypt(secret) } });
  await audit({ actorId: userId, action: 'webhook.create', target: w.id, after: { url, events: input.events, mode: input.mode }, ip });
  return { ...serializeWebhook(w), secret };
}

export async function revealWebhookSecret(userId: string, id: string) {
  const w = await prisma.webhook.findFirst({ where: { id, userId } });
  if (!w) throw notFound('Webhook');
  return { id: w.id, secret: decrypt(w.secretEnc) };
}

export async function deleteWebhook(userId: string, id: string, ip?: string) {
  const w = await prisma.webhook.findFirst({ where: { id, userId } });
  if (!w) throw notFound('Webhook');
  await prisma.webhook.delete({ where: { id } });
  await audit({ actorId: userId, action: 'webhook.delete', target: id, ip });
  return { id, deleted: true };
}

/** Send one delivery now. Updates attempts / status / backoff. Returns the updated row. */
export async function deliverOne(deliveryId: string, fetchImpl: typeof fetch = fetch): Promise<WebhookDelivery> {
  const d = await prisma.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { webhook: true } });
  if (!d) throw notFound('Delivery');
  const body = safeStringify(d.payload);
  const ts = Math.floor(Date.now() / 1000);
  let ok = false;
  let code: number | null = null;
  let error: string | null = null;
  try {
    const secret = decrypt(d.webhook.secretEnc);
    const res = await fetchImpl(d.webhook.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': 'Okxmoney-Webhooks/1.0', 'Okxmoney-Signature': signWebhook(secret, ts, body), 'Okxmoney-Event-Id': d.eventId, 'Okxmoney-Event-Type': d.eventType },
      body,
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
      redirect: 'manual',
    });
    code = res.status;
    ok = res.status >= 200 && res.status < 300;
    if (!ok) error = `HTTP ${res.status}`;
  } catch (err) {
    error = (err as Error).name === 'TimeoutError' ? 'Timed out after 10s' : ((err as Error).message || 'Network error').slice(0, 200);
  }
  const attempts = d.attempts + 1;
  const delay = ok ? null : nextAttemptDelaySec(attempts);
  return prisma.webhookDelivery.update({
    where: { id: d.id },
    data: {
      attempts,
      responseCode: code,
      lastError: ok ? null : error,
      status: ok ? 'SUCCEEDED' : delay === null ? 'FAILED' : 'PENDING',
      nextAttemptAt: ok || delay === null ? null : new Date(Date.now() + delay * 1000),
    },
  });
}

/** Worker job: deliver everything due. A short lease prevents two workers sending the same delivery. */
export async function deliverPendingWebhooks(opts: { limit?: number; fetchImpl?: typeof fetch } = {}): Promise<{ attempted: number; succeeded: number }> {
  const now = new Date();
  const due = await prisma.webhookDelivery.findMany({ where: { status: 'PENDING', nextAttemptAt: { lte: now }, webhook: { active: true } }, orderBy: { nextAttemptAt: 'asc' }, take: opts.limit ?? 100, select: { id: true, nextAttemptAt: true } });
  let attempted = 0;
  let succeeded = 0;
  await Promise.all(
    due.map(async (d) => {
      const lease = await prisma.webhookDelivery.updateMany({ where: { id: d.id, status: 'PENDING', nextAttemptAt: d.nextAttemptAt }, data: { nextAttemptAt: new Date(Date.now() + 60_000) } });
      if (lease.count !== 1) return;
      attempted++;
      const r = await deliverOne(d.id, opts.fetchImpl).catch(() => null);
      if (r?.status === 'SUCCEEDED') succeeded++;
    }),
  );
  return { attempted, succeeded };
}

export async function sendTestEvent(userId: string, webhookId: string) {
  const w = await prisma.webhook.findFirst({ where: { id: webhookId, userId } });
  if (!w) throw notFound('Webhook');
  const type: WebhookEventType = (w.events[0] as WebhookEventType) ?? WEBHOOK_EVENTS[0];
  const eventId = `evt_test_${randomToken(10)}`;
  const payload = toJsonSafe({
    id: eventId,
    type,
    created_at: new Date().toISOString(),
    livemode: false,
    test: true,
    data: { id: 'pay_test_123', object: 'payment', status: 'completed', amount: '1.00', fee: '0.00', currency: 'USDC', to: { platform: 'x', handle: 'jordanlee' }, note: 'Test event from Okxmoney', claim_url: null, expires_at: null, metadata: null, created_at: new Date().toISOString() },
  }) as Prisma.InputJsonValue;
  const d = await prisma.webhookDelivery.create({ data: { webhookId: w.id, eventId, eventType: type, payload, status: 'PENDING', nextAttemptAt: null } });
  const done = await deliverOne(d.id);
  return serializeDelivery(done);
}

export async function listDeliveries(userId: string, webhookId: string) {
  const w = await prisma.webhook.findFirst({ where: { id: webhookId, userId } });
  if (!w) throw notFound('Webhook');
  const rows = await prisma.webhookDelivery.findMany({ where: { webhookId }, orderBy: { createdAt: 'desc' }, take: 100 });
  return rows.map(serializeDelivery);
}

export async function resendDelivery(userId: string, deliveryId: string) {
  const d = await prisma.webhookDelivery.findFirst({ where: { id: deliveryId, webhook: { userId } } });
  if (!d) throw notFound('Delivery');
  const done = await deliverOne(d.id);
  return serializeDelivery(done);
}
