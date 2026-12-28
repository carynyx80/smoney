/** OpenAPI 3.1 document for the public developer API, generated from the shared Zod schemas. */
import { z, type ZodTypeAny } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { CreateCheckoutRequest, CreatePaymentLinkRequest, CreatePaymentRequest, CreateWebhookRequest, ErrorBody, LookupRequest, LookupResponse, PaymentObject, WEBHOOK_EVENTS } from '@okxmoney/shared';
import { env } from '../env';

const schemas: Record<string, ZodTypeAny> = {
  Error: ErrorBody,
  LookupRequest,
  LookupResponse,
  CreatePaymentRequest,
  Payment: PaymentObject,
  PaymentList: z.object({ object: z.literal('list'), data: z.array(PaymentObject), has_more: z.boolean(), next_cursor: z.string().nullable() }),
  Balance: z.object({ balance: z.string(), currency: z.literal('USDC'), mode: z.enum(['test', 'live']) }),
  CreatePaymentLinkRequest,
  CreateCheckoutRequest,
  CreateWebhookRequest,
  Webhook: z.object({ id: z.string(), url: z.string(), events: z.array(z.enum(WEBHOOK_EVENTS)), mode: z.enum(['test', 'live']), active: z.boolean(), createdAt: z.string(), secret: z.string().optional() }),
  WebhookEvent: z.object({ id: z.string(), type: z.enum(WEBHOOK_EVENTS), created_at: z.string(), data: z.record(z.unknown()) }),
};

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (name: string) => ({ content: { 'application/json': { schema: ref(name) } } });
const errors = {
  '400': { description: 'Validation error', ...json('Error') },
  '401': { description: 'Missing or invalid API key', ...json('Error') },
  '403': { description: 'Missing scope or limit reached', ...json('Error') },
  '429': { description: 'Rate limited (120/min per key). See Retry-After.', ...json('Error') },
};
const idem = { name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', maxLength: 255 }, description: 'Required on POSTs that move money. Replays return the original response; a different body returns 422.' };
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
const op = (summary: string, scope: string, extra: object) => ({ summary, description: `Scope: \`${scope}\``, security: [{ bearer: [] }], ...extra });

export function buildOpenApi() {
  const components: Record<string, unknown> = {};
  for (const [name, s] of Object.entries(schemas)) {
    const js = zodToJsonSchema(s, { target: 'openApi3', $refStrategy: 'none' }) as Record<string, unknown>;
    delete js.$schema;
    components[name] = js;
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'Okxmoney API',
      version: '1.0.0',
      description:
        'Send money to anyone by username. Auth with `Authorization: Bearer sm_test_…` (sandbox, fake money) or `sm_live_…`. X Layer (chain id 196) is the only supported blockchain network. Errors are `{ "error": { "code", "message" } }`. Webhooks are signed with `Okxmoney-Signature: t=<unix>,v1=<hex hmac-sha256 of "t.rawBody">`; reject events older than 5 minutes.',
    },
    servers: [{ url: env.API_URL.replace(/\/$/, '') }],
    components: { schemas: components, securitySchemes: { bearer: { type: 'http', scheme: 'bearer', description: 'sm_test_… or sm_live_… API key' } } },
    paths: {
      '/v1/lookup': { post: op('Find people by username, profile link, phone or Okxmoney link', 'read', { requestBody: { required: true, ...json('LookupRequest') }, responses: { '200': { description: 'Matches', ...json('LookupResponse') }, ...errors } }) },
      '/v1/payments': {
        post: op('Send a payment', 'payments:write', { parameters: [idem], requestBody: { required: true, ...json('CreatePaymentRequest') }, responses: { '201': { description: '`completed` for Okxmoney users, `pending_claim` (with claim_url) otherwise', ...json('Payment') }, '402': { description: 'Insufficient funds', ...json('Error') }, '422': { description: 'Idempotency-Key reused with a different body', ...json('Error') }, ...errors } }),
        get: op('List payments (cursor pagination)', 'read', { parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', maximum: 100 } }, { name: 'cursor', in: 'query', schema: { type: 'string' } }], responses: { '200': { description: 'Page', ...json('PaymentList') }, ...errors } }),
      },
      '/v1/payments/{id}': { get: op('Get a payment', 'read', { parameters: [idParam], responses: { '200': { description: 'Payment', ...json('Payment') }, ...errors } }) },
      '/v1/payments/{id}/cancel': { post: op('Cancel an unclaimed payment (full refund incl. fee)', 'payments:write', { parameters: [idParam], responses: { '200': { description: 'Cancelled', ...json('Payment') }, ...errors } }) },
      '/v1/balance': { get: op('Get your balance', 'read', { responses: { '200': { description: 'Balance', ...json('Balance') }, ...errors } }) },
      '/v1/payment-links': {
        post: op('Create a payment link', 'links:write', { requestBody: { required: true, ...json('CreatePaymentLinkRequest') }, responses: { '201': { description: 'Link' }, ...errors } }),
        get: op('List payment links', 'read', { responses: { '200': { description: 'Links' }, ...errors } }),
      },
      '/v1/payment-links/{id}': { delete: op('Delete a payment link', 'links:write', { parameters: [idParam], responses: { '200': { description: 'Deleted' }, ...errors } }) },
      '/v1/checkouts': { post: op('Create a checkout (Pay with username)', 'payments:write', { requestBody: { required: true, ...json('CreateCheckoutRequest') }, responses: { '201': { description: 'Checkout' }, ...errors } }) },
      '/v1/checkouts/{id}': { get: { summary: 'Get a checkout (public)', parameters: [idParam], responses: { '200': { description: 'Checkout' } } } },
      '/v1/webhooks': {
        post: op('Add a webhook endpoint (secret returned once)', 'webhooks:write', { requestBody: { required: true, ...json('CreateWebhookRequest') }, responses: { '201': { description: 'Webhook', ...json('Webhook') }, ...errors } }),
        get: op('List webhook endpoints', 'read', { responses: { '200': { description: 'Webhooks' }, ...errors } }),
      },
      '/v1/webhooks/{id}': { delete: op('Delete a webhook endpoint', 'webhooks:write', { parameters: [idParam], responses: { '200': { description: 'Deleted' }, ...errors } }) },
      '/v1/webhooks/{id}/test': { post: op('Send a test event', 'webhooks:write', { parameters: [idParam], responses: { '200': { description: 'Delivery result' }, ...errors } }) },
    },
    webhooks: Object.fromEntries(WEBHOOK_EVENTS.map((e) => [e, { post: { summary: e, requestBody: { content: { 'application/json': { schema: ref('WebhookEvent') } } }, responses: { '2XX': { description: 'Acknowledge within 10 seconds' } } } }])),
  };
}
