import { normaliseHandle } from '@okxmoney/shared';
import type { ProfileResolver, PublicProfile } from '../types';
import { HttpError, envStr, httpJson, requireEnv, type EnvBag } from '../util';
import type { ResolverPlatform } from './mock';

/** X (Twitter) API v2: GET /2/users/by/username/:username. Needs X_BEARER_TOKEN. */
export class XProfileResolver implements ProfileResolver {
  readonly name = 'resolver-x';
  readonly mode = 'live' as const;
  readonly platform = 'x' as const;
  constructor(private readonly env: EnvBag, private readonly baseUrl = 'https://api.x.com') {}

  async resolve(rawHandle: string, signal?: AbortSignal): Promise<PublicProfile | null> {
    const { X_BEARER_TOKEN } = requireEnv(this.env, 'X profile resolver', ['X_BEARER_TOKEN']);
    const handle = normaliseHandle(rawHandle);
    try {
      const res = await httpJson<{ data?: { id: string; username: string; name: string; profile_image_url?: string; verified?: boolean; public_metrics?: { followers_count: number } } }>(
        'X',
        `${this.baseUrl}/2/users/by/username/${encodeURIComponent(handle)}?user.fields=profile_image_url,public_metrics,verified`,
        { headers: { authorization: `Bearer ${X_BEARER_TOKEN}` }, signal, timeoutMs: 1800 },
      );
      const u = res.data;
      if (!u) return null;
      return {
        platform: 'x',
        platformUserId: u.id,
        handle: u.username.toLowerCase(),
        displayName: u.name,
        avatarUrl: u.profile_image_url?.replace('_normal', '_400x400') ?? null,
        followerCount: u.public_metrics?.followers_count ?? null,
        verified: !!u.verified,
      };
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
  }
}

/** YouTube Data API v3: GET /youtube/v3/channels?part=snippet,statistics&forHandle=@handle. Needs YOUTUBE_API_KEY. */
export class YouTubeProfileResolver implements ProfileResolver {
  readonly name = 'resolver-youtube';
  readonly mode = 'live' as const;
  readonly platform = 'youtube' as const;
  constructor(private readonly env: EnvBag, private readonly baseUrl = 'https://www.googleapis.com') {}

  async resolve(rawHandle: string, signal?: AbortSignal): Promise<PublicProfile | null> {
    const { YOUTUBE_API_KEY } = requireEnv(this.env, 'YouTube profile resolver', ['YOUTUBE_API_KEY']);
    const handle = normaliseHandle(rawHandle);
    const url = `${this.baseUrl}/youtube/v3/channels?part=snippet,statistics&forHandle=${encodeURIComponent('@' + handle)}&key=${encodeURIComponent(YOUTUBE_API_KEY)}`;
    const res = await httpJson<{ items?: { id: string; snippet: { title: string; customUrl?: string; thumbnails?: Record<string, { url: string }> }; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }[] }>(
      'YouTube', url, { signal, timeoutMs: 1800 },
    );
    const ch = res.items?.[0];
    if (!ch) return null;
    const thumbs = ch.snippet.thumbnails ?? {};
    return {
      platform: 'youtube',
      platformUserId: ch.id,
      handle: (ch.snippet.customUrl ?? handle).replace(/^@/, '').toLowerCase(),
      displayName: ch.snippet.title,
      avatarUrl: (thumbs.high ?? thumbs.medium ?? thumbs.default)?.url ?? null,
      followerCount: ch.statistics?.hiddenSubscriberCount ? null : ch.statistics?.subscriberCount ? Number(ch.statistics.subscriberCount) : null,
      verified: false,
    };
  }
}

/** GitHub REST: GET /users/:username. GITHUB_TOKEN is optional (raises the rate limit). */
export class GitHubProfileResolver implements ProfileResolver {
  readonly name = 'resolver-github';
  readonly mode = 'live' as const;
  readonly platform = 'github' as const;
  constructor(private readonly env: EnvBag, private readonly baseUrl = 'https://api.github.com') {}

  async resolve(rawHandle: string, signal?: AbortSignal): Promise<PublicProfile | null> {
    const handle = normaliseHandle(rawHandle);
    const token = envStr(this.env, 'GITHUB_TOKEN');
    const headers: Record<string, string> = { 'x-github-api-version': '2022-11-28', 'user-agent': 'okxmoney-resolver' };
    if (token) headers.authorization = `Bearer ${token}`;
    try {
      const u = await httpJson<{ id: number; login: string; name: string | null; avatar_url: string; followers: number; type: string }>(
        'GitHub', `${this.baseUrl}/users/${encodeURIComponent(handle)}`, { headers, signal, timeoutMs: 1800 },
      );
      return {
        platform: 'github',
        platformUserId: String(u.id),
        handle: u.login.toLowerCase(),
        displayName: u.name ?? u.login,
        avatarUrl: u.avatar_url,
        followerCount: u.followers,
        verified: false,
      };
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) return null;
      throw e;
    }
  }
}

/**
 * TikTok, Instagram, Telegram, Facebook (and X / YouTube without API keys): there is no official public username-lookup API we may
 * use for arbitrary handles, and scraping public pages is against their terms. These resolvers are
 * deliberately disabled and return null; lookup then offers the handle as an unconfirmed profile
 * (with a link to the public page) so people can still be paid, and they claim by signing in. Replace with an official partner
 * API here if one becomes available.
 */
export class DisabledProfileResolver implements ProfileResolver {
  readonly mode = 'live' as const;
  readonly name: string;
  /** cannot say whether a handle exists: lookup offers the handle as "unconfirmed" instead */
  readonly canConfirm = false;
  constructor(readonly platform: ResolverPlatform) {
    this.name = `resolver-${platform}`;
  }
  async resolve(): Promise<PublicProfile | null> {
    return null;
  }
}
