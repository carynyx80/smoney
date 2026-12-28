import { normaliseHandle, type Platform } from '@okxmoney/shared';
import type { OAuthProfile, OAuthProvider } from '../types';
import { mockAvatarUrl, mockPlatformUserId, mockProfile, type ResolverPlatform } from '../resolvers/mock';

export type OAuthPlatform = 'x' | 'instagram' | 'tiktok' | 'facebook' | 'telegram' | 'youtube' | 'github';
export const OAUTH_PLATFORMS: OAuthPlatform[] = ['x', 'instagram', 'tiktok', 'facebook', 'telegram', 'youtube', 'github'];

/**
 * Paper-mode OAuth. `getAuthorizeUrl` skips the provider and sends the browser straight back to the
 * callback with a fake code. `exchangeCode` accepts:
 *   - `mock_handle:<handle>`  -> logs in as that handle
 *   - anything else           -> logs in as MOCK_OAUTH_HANDLE (default `jordanlee`)
 * The resulting platformUserId matches the mock resolver and `mockPlatformUserId`, so escrows
 * created from mock lookups are claimable.
 */
export class MockOAuthProvider implements OAuthProvider {
  readonly mode = 'mock' as const;
  readonly name: string;
  constructor(readonly platform: OAuthPlatform, private readonly defaultHandle = 'jordanlee') {
    this.name = `oauth-${platform}`;
  }

  getAuthorizeUrl({ state, redirectUri }: { state: string; codeChallenge: string; redirectUri: string }): string {
    const u = new URL(redirectUri);
    u.searchParams.set('code', `mock.${state}`);
    u.searchParams.set('state', state);
    return u.toString();
  }

  async exchangeCode({ code }: { code: string; codeVerifier: string; redirectUri: string }): Promise<OAuthProfile> {
    if (!code) throw new Error('missing code');
    const handle = normaliseHandle(code.startsWith('mock_handle:') ? code.slice('mock_handle:'.length) : this.defaultHandle);
    const p = mockProfile(this.platform as ResolverPlatform, handle);
    return {
      platform: this.platform as Platform,
      platformUserId: mockPlatformUserId(this.platform, handle),
      handle,
      displayName: p?.displayName ?? handle,
      avatarUrl: p?.avatarUrl ?? mockAvatarUrl(this.platform, handle),
      followerCount: p?.followerCount ?? null,
      verified: p?.verified ?? false,
    };
  }
}
