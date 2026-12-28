import { z } from 'zod';
import { NETWORK_IDS } from './chains';

export const PlatformSchema = z.enum(['x', 'instagram', 'tiktok', 'facebook', 'telegram', 'youtube', 'github', 'whatsapp', 'okxmoney']);
export const AmountString = z.string().regex(/^\d+(\.\d{1,6})?$/, 'Amount like "25.00"');
export const NetworkSchema = z.enum(NETWORK_IDS, { errorMap: () => ({ message: 'Okxmoney only supports X Layer ("xlayer").' }) });
export const TokenSchema = z.enum(['USDC', 'USDT']);

export const ErrorBody = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
export type ErrorBody = z.infer<typeof ErrorBody>;

// ---------- Lookup ----------
export const LookupRequest = z.object({ query: z.string().min(1).max(200) });
export const ProfileMatch = z.object({
  id: z.string(), // stable key: `${platform}:${platformUserId ?? handle}`
  platform: PlatformSchema,
  platformUserId: z.string().nullable(),
  handle: z.string(),
  displayName: z.string(),
  avatarUrl: z.string().nullable(),
  followerCount: z.number().int().nullable(),
  verified: z.boolean(),
  onOkxmoney: z.boolean(),
  okxmoneyUserId: z.string().nullable(),
  /** the platform has no lookup we may use: the handle is valid but the profile was not checked */
  unconfirmed: z.boolean().optional(),
  /** public profile page, so the sender can check it is the right person */
  profileUrl: z.string().nullable().optional(),
});
export type ProfileMatch = z.infer<typeof ProfileMatch>;
export const LookupResponse = z.object({
  query: z.string(),
  kind: z.enum(['handle', 'profile', 'phone', 'okxmoney', 'invalid']),
  matches: z.array(ProfileMatch),
  failedProviders: z.array(PlatformSchema),
  phone: z.string().nullable(),
  cached: z.boolean(),
});
export type LookupResponse = z.infer<typeof LookupResponse>;

// ---------- Payments ----------
export const Recipient = z.object({ platform: PlatformSchema, handle: z.string().min(1), platformUserId: z.string().optional() });
export type Recipient = z.infer<typeof Recipient>;
export const CreatePaymentRequest = z.object({
  to: Recipient,
  amount: AmountString,
  currency: z.literal('USDC').default('USDC'),
  note: z.string().max(280).optional(),
  metadata: z.record(z.unknown()).optional(),
});
export type CreatePaymentRequest = z.infer<typeof CreatePaymentRequest>;
export const PaymentStatus = z.enum(['completed', 'pending_claim', 'claimed', 'refunded', 'cancelled', 'failed']);
export const PaymentObject = z.object({
  id: z.string(),
  object: z.literal('payment'),
  status: PaymentStatus,
  amount: z.string(),
  fee: z.string(),
  currency: z.literal('USDC'),
  to: Recipient,
  note: z.string().nullable(),
  claim_url: z.string().nullable(),
  expires_at: z.string().nullable(),
  metadata: z.record(z.unknown()).nullable(),
  created_at: z.string(),
});
export type PaymentObject = z.infer<typeof PaymentObject>;

// ---------- Webhooks ----------
export const WEBHOOK_EVENTS = ['payment.created', 'payment.claimed', 'payment.refunded', 'checkout.paid', 'deposit.credited', 'cashout.updated', 'card.transaction'] as const;
export const WebhookEventType = z.enum(WEBHOOK_EVENTS);
export type WebhookEventType = z.infer<typeof WebhookEventType>;
export const CreateWebhookRequest = z.object({ url: z.string().url(), events: z.array(WebhookEventType).min(1).default([...WEBHOOK_EVENTS]) });

// ---------- Links / checkouts ----------
export const CreatePaymentLinkRequest = z.object({
  type: z.enum(['FIXED', 'OPEN', 'TIP']),
  amount: AmountString.optional(),
  suggestedAmounts: z.array(AmountString).max(6).optional(),
  note: z.string().max(280).optional(),
  expiresAt: z.string().datetime().optional(),
});
export const CreateCheckoutRequest = z.object({
  amount: AmountString,
  currency: z.literal('USDC').default('USDC'),
  description: z.string().max(280),
  successUrl: z.string().url(),
  cancelUrl: z.string().url(),
  metadata: z.record(z.unknown()).optional(),
});

// ---------- API key scopes ----------
export const API_SCOPES = ['read', 'payments:write', 'links:write', 'webhooks:write'] as const;
export const ApiScope = z.enum(API_SCOPES);
export type ApiScope = z.infer<typeof ApiScope>;

// ---------- Notifications ----------
export const NOTIFICATION_TYPES = ['payment.received', 'claim.opened', 'payment.claimed', 'payment.refunded', 'deposit.credited', 'cashout.updated', 'card.transaction', 'request.received', 'checkout.approval'] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

// ---------- Realtime (WebSocket) messages ----------
export type RealtimeMessage =
  | { type: 'balance'; balance: string }
  | { type: 'activity'; item: unknown }
  | { type: 'notification'; notification: unknown }
  | { type: 'checkout'; checkoutId: string; status: string };
