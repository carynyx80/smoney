import type { OAuthProfile, OAuthProvider } from '../types';
import { hmacHex, httpJson, requireEnv, safeEqualStr, sha256Bytes, type EnvBag } from '../util';
import type { OAuthPlatform } from './mock';

type AuthParams = { state: string; codeChallenge: string; redirectUri: string };
type ExchangeParams = { code: string; codeVerifier: string; redirectUri: string };

abstract class RealOAuth implements OAuthProvider {
  readonly mode = 'live' as const;
  readonly name: string;
  constructor(readonly platform: OAuthPlatform, protected readonly env: EnvBag) {
    this.name = `oauth-${platform}`;
  }
  abstract getAuthorizeUrl(p: AuthParams): string;
  abstract exchangeCode(p: ExchangeParams): Promise<OAuthProfile>;
  protected url(base: string, params: Record<string, string>): string {
    const u = new URL(base);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    return u.toString();
  }
}

/** X OAuth 2.0 with PKCE (S256). Scopes: users.read tweet.read. */
export class XOAuth extends RealOAuth {
  constructor(env: EnvBag) { super('x', env); }
  getAuthorizeUrl({ state, codeChallenge, redirectUri }: AuthParams): string {
    const { X_CLIENT_ID } = requireEnv(this.env, 'X OAuth', ['X_CLIENT_ID']);
    return this.url('https://x.com/i/oauth2/authorize', {
      response_type: 'code', client_id: X_CLIENT_ID, redirect_uri: redirectUri, scope: 'users.read tweet.read',
      state, code_challenge: codeChallenge, code_challenge_method: 'S256',
    });
  }
  async exchangeCode({ code, codeVerifier, redirectUri }: ExchangeParams): Promise<OAuthProfile> {
    const { X_CLIENT_ID, X_CLIENT_SECRET } = requireEnv(this.env, 'X OAuth', ['X_CLIENT_ID', 'X_CLIENT_SECRET']);
    const tok = await httpJson<{ access_token: string }>('X', 'https://api.x.com/2/oauth2/token', {
      headers: { authorization: `Basic ${Buffer.from(`${X_CLIENT_ID}:${X_CLIENT_SECRET}`).toString('base64')}` },
      form: { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: codeVerifier, client_id: X_CLIENT_ID },
    });
    const me = await httpJson<{ data: { id: string; username: string; name: string; profile_image_url?: string; verified?: boolean; public_metrics?: { followers_count: number } } }>(
      'X', 'https://api.x.com/2/users/me?user.fields=profile_image_url,public_metrics,verified',
      { headers: { authorization: `Bearer ${tok.access_token}` } },
    );
    const u = me.data;
    return { platform: 'x', platformUserId: u.id, handle: u.username.toLowerCase(), displayName: u.name, avatarUrl: u.profile_image_url ?? null, followerCount: u.public_metrics?.followers_count ?? null, verified: !!u.verified };
  }
}

/** Instagram API with Instagram Login (business/creator accounts). No PKCE. */
export class InstagramOAuth extends RealOAuth {
  constructor(env: EnvBag) { super('instagram', env); }
  getAuthorizeUrl({ state, redirectUri }: AuthParams): string {
    const { INSTAGRAM_CLIENT_ID } = requireEnv(this.env, 'Instagram OAuth', ['INSTAGRAM_CLIENT_ID']);
    return this.url('https://www.instagram.com/oauth/authorize', {
      client_id: INSTAGRAM_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'instagram_business_basic', state,
    });
  }
  async exchangeCode({ code, redirectUri }: ExchangeParams): Promise<OAuthProfile> {
    const { INSTAGRAM_CLIENT_ID, INSTAGRAM_CLIENT_SECRET } = requireEnv(this.env, 'Instagram OAuth', ['INSTAGRAM_CLIENT_ID', 'INSTAGRAM_CLIENT_SECRET']);
    const tok = await httpJson<{ access_token: string; user_id: number | string }>('Instagram', 'https://api.instagram.com/oauth/access_token', {
      form: { client_id: INSTAGRAM_CLIENT_ID, client_secret: INSTAGRAM_CLIENT_SECRET, grant_type: 'authorization_code', redirect_uri: redirectUri, code },
    });
    const me = await httpJson<{ user_id?: string; id: string; username: string; name?: string; profile_picture_url?: string; followers_count?: number }>(
      'Instagram', `https://graph.instagram.com/me?fields=user_id,username,name,profile_picture_url,followers_count&access_token=${encodeURIComponent(tok.access_token)}`,
    );
    return { platform: 'instagram', platformUserId: String(me.user_id ?? me.id ?? tok.user_id), handle: me.username.toLowerCase(), displayName: me.name || me.username, avatarUrl: me.profile_picture_url ?? null, followerCount: me.followers_count ?? null, verified: false };
  }
}

/** TikTok Login Kit v2 with PKCE. */
export class TikTokOAuth extends RealOAuth {
  constructor(env: EnvBag) { super('tiktok', env); }
  getAuthorizeUrl({ state, codeChallenge, redirectUri }: AuthParams): string {
    const { TIKTOK_CLIENT_KEY } = requireEnv(this.env, 'TikTok OAuth', ['TIKTOK_CLIENT_KEY']);
    return this.url('https://www.tiktok.com/v2/auth/authorize/', {
      client_key: TIKTOK_CLIENT_KEY, response_type: 'code', scope: 'user.info.basic,user.info.profile,user.info.stats',
      redirect_uri: redirectUri, state, code_challenge: codeChallenge, code_challenge_method: 'S256',
    });
  }
  async exchangeCode({ code, codeVerifier, redirectUri }: ExchangeParams): Promise<OAuthProfile> {
    const { TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET } = requireEnv(this.env, 'TikTok OAuth', ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET']);
    const tok = await httpJson<{ access_token: string; open_id: string }>('TikTok', 'https://open.tiktokapis.com/v2/oauth/token/', {
      form: { client_key: TIKTOK_CLIENT_KEY, client_secret: TIKTOK_CLIENT_SECRET, code, grant_type: 'authorization_code', redirect_uri: redirectUri, code_verifier: codeVerifier },
    });
    const res = await httpJson<{ data: { user: { open_id: string; username?: string; display_name: string; avatar_url?: string; follower_count?: number; is_verified?: boolean } } }>(
      'TikTok', 'https://open.tiktokapis.com/v2/user/info/?fields=open_id,username,display_name,avatar_url,follower_count,is_verified',
      { headers: { authorization: `Bearer ${tok.access_token}` } },
    );
    const u = res.data.user;
    return { platform: 'tiktok', platformUserId: u.open_id, handle: (u.username ?? u.display_name).toLowerCase(), displayName: u.display_name, avatarUrl: u.avatar_url ?? null, followerCount: u.follower_count ?? null, verified: !!u.is_verified };
  }
}

/** Facebook Login (Graph API v19) with PKCE. Facebook does not expose a username; handle = id. */
export class FacebookOAuth extends RealOAuth {
  constructor(env: EnvBag) { super('facebook', env); }
  getAuthorizeUrl({ state, codeChallenge, redirectUri }: AuthParams): string {
    const { FACEBOOK_APP_ID } = requireEnv(this.env, 'Facebook OAuth', ['FACEBOOK_APP_ID']);
    return this.url('https://www.facebook.com/v19.0/dialog/oauth', {
      client_id: FACEBOOK_APP_ID, redirect_uri: redirectUri, state, response_type: 'code', scope: 'public_profile',
      code_challenge: codeChallenge, code_challenge_method: 'S256',
    });
  }
  async exchangeCode({ code, codeVerifier, redirectUri }: ExchangeParams): Promise<OAuthProfile> {
    const { FACEBOOK_APP_ID, FACEBOOK_APP_SECRET } = requireEnv(this.env, 'Facebook OAuth', ['FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET']);
    const q = new URLSearchParams({ client_id: FACEBOOK_APP_ID, client_secret: FACEBOOK_APP_SECRET, redirect_uri: redirectUri, code, code_verifier: codeVerifier });
    const tok = await httpJson<{ access_token: string }>('Facebook', `https://graph.facebook.com/v19.0/oauth/access_token?${q}`);
    const me = await httpJson<{ id: string; name: string; picture?: { data?: { url?: string } } }>(
      'Facebook', `https://graph.facebook.com/v19.0/me?fields=id,name,picture.type(large)&access_token=${encodeURIComponent(tok.access_token)}`,
    );
    return { platform: 'facebook', platformUserId: me.id, handle: me.id, displayName: me.name, avatarUrl: me.picture?.data?.url ?? null, followerCount: null, verified: false };
  }
}

/**
 * Telegram Login (not OAuth2). `getAuthorizeUrl` returns the oauth.telegram.org URL; Telegram sends
 * the user back with signed auth data. Pass that data as `code` (JSON or base64url JSON):
 * `{ id, first_name, last_name?, username?, photo_url?, auth_date, hash }`.
 * Verified per https://core.telegram.org/widgets/login#checking-authorization.
 */
export class TelegramOAuth extends RealOAuth {
  constructor(env: EnvBag) { super('telegram', env); }
  getAuthorizeUrl({ redirectUri }: AuthParams): string {
    const { TELEGRAM_BOT_TOKEN } = requireEnv(this.env, 'Telegram login', ['TELEGRAM_BOT_TOKEN']);
    const botId = TELEGRAM_BOT_TOKEN.split(':')[0]!;
    return this.url('https://oauth.telegram.org/auth', { bot_id: botId, origin: new URL(redirectUri).origin, return_to: redirectUri, request_access: 'write' });
  }
  async exchangeCode({ code }: ExchangeParams): Promise<OAuthProfile> {
    const { TELEGRAM_BOT_TOKEN } = requireEnv(this.env, 'Telegram login', ['TELEGRAM_BOT_TOKEN']);
    const data = TelegramOAuth.parse(code);
    if (!TelegramOAuth.verify(data, TELEGRAM_BOT_TOKEN)) throw new Error('Telegram login data failed verification');
    const username = data.username ? String(data.username).toLowerCase() : String(data.id);
    return {
      platform: 'telegram', platformUserId: String(data.id), handle: username,
      displayName: [data.first_name, data.last_name].filter(Boolean).join(' ') || username,
      avatarUrl: data.photo_url ? String(data.photo_url) : null, followerCount: null, verified: false,
    };
  }
  static parse(code: string): Record<string, string | number> {
    try { return JSON.parse(code); } catch { return JSON.parse(Buffer.from(code, 'base64url').toString('utf8')); }
  }
  static verify(data: Record<string, string | number>, botToken: string, maxAgeSec = 86400, now = Date.now()): boolean {
    const { hash, ...rest } = data;
    if (!hash) return false;
    if (now / 1000 - Number(rest.auth_date) > maxAgeSec) return false;
    const checkString = Object.keys(rest).sort().map((k) => `${k}=${rest[k]}`).join('\n');
    return safeEqualStr(hmacHex(sha256Bytes(botToken), checkString), String(hash));
  }
}

/** Google OAuth 2.0 (PKCE) + YouTube Data API channels?mine=true. */
export class YouTubeOAuth extends RealOAuth {
  constructor(env: EnvBag) { super('youtube', env); }
  getAuthorizeUrl({ state, codeChallenge, redirectUri }: AuthParams): string {
    const { YOUTUBE_CLIENT_ID } = requireEnv(this.env, 'YouTube (Google) OAuth', ['YOUTUBE_CLIENT_ID']);
    return this.url('https://accounts.google.com/o/oauth2/v2/auth', {
      client_id: YOUTUBE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'https://www.googleapis.com/auth/youtube.readonly',
      state, code_challenge: codeChallenge, code_challenge_method: 'S256', access_type: 'online', prompt: 'select_account',
    });
  }
  async exchangeCode({ code, codeVerifier, redirectUri }: ExchangeParams): Promise<OAuthProfile> {
    const { YOUTUBE_CLIENT_ID, YOUTUBE_CLIENT_SECRET } = requireEnv(this.env, 'YouTube (Google) OAuth', ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET']);
    const tok = await httpJson<{ access_token: string }>('Google', 'https://oauth2.googleapis.com/token', {
      form: { client_id: YOUTUBE_CLIENT_ID, client_secret: YOUTUBE_CLIENT_SECRET, code, code_verifier: codeVerifier, grant_type: 'authorization_code', redirect_uri: redirectUri },
    });
    const res = await httpJson<{ items?: { id: string; snippet: { title: string; customUrl?: string; thumbnails?: Record<string, { url: string }> }; statistics?: { subscriberCount?: string } }[] }>(
      'YouTube', 'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', { headers: { authorization: `Bearer ${tok.access_token}` } },
    );
    const ch = res.items?.[0];
    if (!ch) throw new Error('This Google account has no YouTube channel');
    const t = ch.snippet.thumbnails ?? {};
    return {
      platform: 'youtube', platformUserId: ch.id, handle: (ch.snippet.customUrl ?? ch.id).replace(/^@/, '').toLowerCase(), displayName: ch.snippet.title,
      avatarUrl: (t.high ?? t.default)?.url ?? null, followerCount: ch.statistics?.subscriberCount ? Number(ch.statistics.subscriberCount) : null, verified: false,
    };
  }
}

/** GitHub OAuth app (supports PKCE). */
export class GitHubOAuth extends RealOAuth {
  constructor(env: EnvBag) { super('github', env); }
  getAuthorizeUrl({ state, codeChallenge, redirectUri }: AuthParams): string {
    const { GITHUB_CLIENT_ID } = requireEnv(this.env, 'GitHub OAuth', ['GITHUB_CLIENT_ID']);
    return this.url('https://github.com/login/oauth/authorize', {
      client_id: GITHUB_CLIENT_ID, redirect_uri: redirectUri, scope: 'read:user', state, code_challenge: codeChallenge, code_challenge_method: 'S256', allow_signup: 'false',
    });
  }
  async exchangeCode({ code, codeVerifier, redirectUri }: ExchangeParams): Promise<OAuthProfile> {
    const { GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET } = requireEnv(this.env, 'GitHub OAuth', ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET']);
    const tok = await httpJson<{ access_token?: string; error?: string }>('GitHub', 'https://github.com/login/oauth/access_token', {
      form: { client_id: GITHUB_CLIENT_ID, client_secret: GITHUB_CLIENT_SECRET, code, redirect_uri: redirectUri, code_verifier: codeVerifier },
    });
    if (!tok.access_token) throw new Error(`GitHub OAuth error: ${tok.error ?? 'no token'}`);
    const u = await httpJson<{ id: number; login: string; name: string | null; avatar_url: string; followers: number }>('GitHub', 'https://api.github.com/user', {
      headers: { authorization: `Bearer ${tok.access_token}`, 'user-agent': 'okxmoney-oauth' },
    });
    return { platform: 'github', platformUserId: String(u.id), handle: u.login.toLowerCase(), displayName: u.name ?? u.login, avatarUrl: u.avatar_url, followerCount: u.followers, verified: false };
  }
}
