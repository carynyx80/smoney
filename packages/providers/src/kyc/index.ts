import { DisabledKyc } from '../disabled';
import type { KycLevel, KycPayload, KycProvider } from '../types';
import { envStr, headerValue, hmacHex, httpJson, makeId, requireEnv, safeEqualStr, sha256Hex, verifyTimestampedHmac, type EnvBag } from '../util';

type KycStatus = 'approved' | 'pending' | 'rejected';
type KycResult = { caseId: string; status: KycStatus; level: KycLevel };

/**
 * Paper KYC: `submit` approves at level FULL straight away. A last name of "reject" (any case)
 * is rejected, and "pending" stays pending, so every UI state can be demoed.
 */
export class MockKyc implements KycProvider {
  readonly name = 'mock-kyc';
  readonly mode = 'mock' as const;
  private cases = new Map<string, KycResult>();

  async startCase(userId: string): Promise<{ caseId: string; widgetUrl: string | null }> {
    const caseId = `kyc_mock_${sha256Hex(userId).slice(0, 10)}_${makeId('c').slice(-6)}`;
    this.cases.set(caseId, { caseId, status: 'pending', level: 'NONE' });
    return { caseId, widgetUrl: null };
  }

  async submit(caseId: string, payload: KycPayload): Promise<{ status: KycStatus; level: KycLevel }> {
    const ln = payload.lastName.trim().toLowerCase();
    const r: KycResult = ln === 'reject' ? { caseId, status: 'rejected', level: 'NONE' } : ln === 'pending' ? { caseId, status: 'pending', level: 'NONE' } : { caseId, status: 'approved', level: 'FULL' };
    this.cases.set(caseId, r);
    return { status: r.status, level: r.level };
  }

  /** Body: `{ "events": [{ caseId, status, level }] }` */
  async handleWebhook(rawBody: string): Promise<KycResult[]> {
    return (JSON.parse(rawBody) as { events?: KycResult[] }).events ?? [];
  }
}

/**
 * Sumsub. Base https://api.sumsub.com. Signed headers: X-App-Token, X-App-Access-Ts,
 * X-App-Access-Sig = hex HMAC-SHA256(secret, ts + METHOD + path + body).
 *   POST /resources/applicants?levelName=<SUMSUB_LEVEL_NAME>  { externalUserId, fixedInfo }
 *   POST /resources/accessTokens?userId=..&levelName=..        -> { token } for the WebSDK
 * Webhook: X-Payload-Digest = hex HMAC-SHA256(body, SUMSUB_SECRET_KEY); type applicantReviewed, reviewResult.reviewAnswer GREEN|RED.
 */
export class SumsubKyc implements KycProvider {
  readonly name = 'sumsub';
  readonly mode = 'sandbox' as const;
  constructor(private readonly env: EnvBag) {}
  private get level() { return envStr(this.env, 'SUMSUB_LEVEL_NAME') ?? 'basic-kyc-level'; }

  private call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const { SUMSUB_APP_TOKEN, SUMSUB_SECRET_KEY } = requireEnv(this.env, 'Sumsub', ['SUMSUB_APP_TOKEN', 'SUMSUB_SECRET_KEY']);
    const ts = Math.floor(Date.now() / 1000).toString();
    const bodyStr = body === undefined ? '' : JSON.stringify(body);
    const sig = hmacHex(SUMSUB_SECRET_KEY, ts + method + path + bodyStr);
    return httpJson<T>('Sumsub', `https://api.sumsub.com${path}`, { method, body: body === undefined ? undefined : bodyStr, headers: { 'X-App-Token': SUMSUB_APP_TOKEN, 'X-App-Access-Ts': ts, 'X-App-Access-Sig': sig } });
  }

  async startCase(userId: string): Promise<{ caseId: string; widgetUrl: string | null }> {
    const a = await this.call<{ id: string }>('POST', `/resources/applicants?levelName=${encodeURIComponent(this.level)}`, { externalUserId: userId });
    await this.call<{ token: string }>('POST', `/resources/accessTokens?userId=${encodeURIComponent(userId)}&levelName=${encodeURIComponent(this.level)}`);
    return { caseId: a.id, widgetUrl: null }; // the web app opens the Sumsub WebSDK with the access token
  }

  async submit(caseId: string, p: KycPayload): Promise<{ status: KycStatus; level: KycLevel }> {
    await this.call('POST', `/resources/applicants/${caseId}/fixedInfo`, { firstName: p.firstName, lastName: p.lastName, dob: p.dob, country: p.country, addresses: [{ street: p.addressLine, country: p.country }] });
    await this.call('POST', `/resources/applicants/${caseId}/status/pending`);
    return { status: 'pending', level: 'NONE' };
  }

  async handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<KycResult[]> {
    const { SUMSUB_SECRET_KEY } = requireEnv(this.env, 'Sumsub', ['SUMSUB_SECRET_KEY']);
    if (!safeEqualStr(hmacHex(SUMSUB_SECRET_KEY, rawBody), headerValue(headers, 'x-payload-digest') ?? '')) throw new Error('Invalid Sumsub signature');
    const evt = JSON.parse(rawBody) as { applicantId: string; type: string; reviewResult?: { reviewAnswer: 'GREEN' | 'RED' } };
    if (evt.type !== 'applicantReviewed') return [{ caseId: evt.applicantId, status: 'pending', level: 'NONE' }];
    const ok = evt.reviewResult?.reviewAnswer === 'GREEN';
    return [{ caseId: evt.applicantId, status: ok ? 'approved' : 'rejected', level: ok ? 'FULL' : 'NONE' }];
  }
}

/**
 * Persona. Base https://withpersona.com/api/v1, Bearer PERSONA_API_KEY.
 *   POST /inquiries { data: { attributes: { inquiry-template-id, reference-id } } } -> hosted flow
 *   https://withpersona.com/verify?inquiry-id=..
 * Webhook: `Persona-Signature: t=..,v1=..` hex HMAC-SHA256 of `t.body` with PERSONA_WEBHOOK_SECRET.
 */
export class PersonaKyc implements KycProvider {
  readonly name = 'persona';
  readonly mode = 'sandbox' as const;
  constructor(private readonly env: EnvBag) {}

  async startCase(userId: string): Promise<{ caseId: string; widgetUrl: string | null }> {
    const { PERSONA_API_KEY, PERSONA_TEMPLATE_ID } = requireEnv(this.env, 'Persona', ['PERSONA_API_KEY', 'PERSONA_TEMPLATE_ID']);
    const res = await httpJson<{ data: { id: string } }>('Persona', 'https://withpersona.com/api/v1/inquiries', {
      headers: { authorization: `Bearer ${PERSONA_API_KEY}`, 'persona-version': '2023-01-05' },
      body: { data: { attributes: { 'inquiry-template-id': PERSONA_TEMPLATE_ID, 'reference-id': userId } } },
    });
    return { caseId: res.data.id, widgetUrl: `https://withpersona.com/verify?inquiry-id=${encodeURIComponent(res.data.id)}` };
  }

  async submit(_caseId: string, _p: KycPayload): Promise<{ status: KycStatus; level: KycLevel }> {
    requireEnv(this.env, 'Persona', ['PERSONA_API_KEY']);
    return { status: 'pending', level: 'NONE' }; // data is collected in Persona's hosted flow
  }

  async handleWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<KycResult[]> {
    const { PERSONA_WEBHOOK_SECRET } = requireEnv(this.env, 'Persona', ['PERSONA_WEBHOOK_SECRET']);
    if (!verifyTimestampedHmac(PERSONA_WEBHOOK_SECRET, headerValue(headers, 'persona-signature'), rawBody)) throw new Error('Invalid Persona signature');
    const evt = JSON.parse(rawBody) as { data: { attributes: { name: string; payload: { data: { id: string; attributes: { status: string } } } } } };
    const inq = evt.data.attributes.payload.data;
    const s = inq.attributes.status;
    const status: KycStatus = s === 'approved' || s === 'completed' ? 'approved' : s === 'declined' || s === 'failed' ? 'rejected' : 'pending';
    return [{ caseId: inq.id, status, level: status === 'approved' ? 'FULL' : 'NONE' }];
  }
}

export function createKyc(env: EnvBag, paper: boolean, provider: string): KycProvider {
  if (paper) return new MockKyc();
  if (provider === 'sumsub') return new SumsubKyc(env);
  if (provider === 'persona') return new PersonaKyc(env);
  return new DisabledKyc();
}
