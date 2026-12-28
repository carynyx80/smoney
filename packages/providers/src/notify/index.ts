import { DisabledOtpSender } from '../disabled';
import type { Platform } from '@okxmoney/shared';
import type { EmailSender, OtpSender, PushSender, SocialNotifier } from '../types';
import { httpJson, maskPhone, requireEnv, sha256Hex, type EnvBag } from '../util';

type Log = (msg: string) => void;
const defaultLog: Log = (m) => console.log(m);

/**
 * Paper OTP: prints the code with a masked number (paper mode only; the UI also shows it in a dev
 * banner). Keeps the last code per phone in memory for tests (`lastCode`).
 */
export class MockOtpSender implements OtpSender {
  readonly name = 'mock-otp';
  readonly mode = 'mock' as const;
  private last = new Map<string, string>();
  /** `revealCode` is true only in paper mode; outside paper mode the code is never logged. */
  constructor(private readonly log: Log = defaultLog, private readonly revealCode = true) {}
  async send(phone: string, code: string): Promise<void> {
    this.last.set(phone, code);
    this.log(this.revealCode ? `[paper-otp] code for ${maskPhone(phone)}: ${code}` : `[mock-otp] code generated for ${maskPhone(phone)} (not delivered: OTP_PROVIDER=mock)`);
  }
  lastCode(phone: string): string | undefined { return this.last.get(phone); }
}

/** Twilio Programmable Messaging. If TWILIO_FROM starts with `whatsapp:`, sends over WhatsApp. */
export class TwilioOtpSender implements OtpSender {
  readonly name = 'twilio';
  readonly mode = 'live' as const;
  constructor(private readonly env: EnvBag) {}
  async send(phone: string, code: string): Promise<void> {
    const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM } = requireEnv(this.env, 'Twilio', ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM']);
    const to = TWILIO_FROM.startsWith('whatsapp:') ? `whatsapp:${phone}` : phone;
    await httpJson('Twilio', `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`, {
      headers: { authorization: `Basic ${Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64')}` },
      form: { To: to, From: TWILIO_FROM, Body: `Your Okxmoney code is ${code}. It expires in 10 minutes. Never share it.` },
    });
  }
}

/** Logs only a hash of the recipient and the subject (no PII, no body). */
export class MockEmailSender implements EmailSender {
  readonly name = 'mock-email';
  readonly mode = 'mock' as const;
  readonly sent: { toHash: string; subject: string }[] = [];
  constructor(private readonly log: Log = defaultLog) {}
  async send(to: string, subject: string, _text: string): Promise<void> {
    const toHash = sha256Hex(to.toLowerCase()).slice(0, 10);
    this.sent.push({ toHash, subject });
    this.log(`[paper-email] to=${toHash} subject="${subject}"`);
  }
}

export class MockPushSender implements PushSender {
  readonly name = 'mock-push';
  readonly mode = 'mock' as const;
  readonly sent: { userId: string; title: string }[] = [];
  constructor(private readonly log: Log = defaultLog) {}
  async send(userId: string, title: string, _body: string): Promise<void> {
    this.sent.push({ userId, title });
    this.log(`[paper-push] user=${userId} title="${title}"`);
  }
}

/** Never DMs anyone. Records the request so the UI can show "link ready to share". */
export class MockSocialNotifier implements SocialNotifier {
  readonly name = 'mock-social';
  readonly mode = 'mock' as const;
  readonly sent: { platform: Platform; handleHash: string }[] = [];
  constructor(private readonly log: Log = defaultLog) {}
  async notify({ platform, handle }: { platform: Platform; handle: string; message: string; claimUrl: string }): Promise<{ sent: boolean }> {
    const handleHash = sha256Hex(handle).slice(0, 10);
    this.sent.push({ platform, handleHash });
    this.log(`[paper-social] would notify ${platform}:${handleHash}`);
    return { sent: true };
  }
}

export function createOtp(env: EnvBag, paper: boolean, provider: string): OtpSender {
  if (paper) return new MockOtpSender(defaultLog, paper);
  if (provider === 'twilio') return new TwilioOtpSender(env);
  return new DisabledOtpSender();
}
