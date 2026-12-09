import type { OAuthProvider } from '../types';
import type { EnvBag } from '../util';
import { MockOAuthProvider, OAUTH_PLATFORMS, type OAuthPlatform } from './mock';
import { FacebookOAuth, GitHubOAuth, InstagramOAuth, TelegramOAuth, TikTokOAuth, XOAuth, YouTubeOAuth } from './real';

export * from './mock';
export * from './real';

export function createOAuth(env: EnvBag, paper: boolean): Record<OAuthPlatform, OAuthProvider> {
  if (paper) return Object.fromEntries(OAUTH_PLATFORMS.map((p) => [p, new MockOAuthProvider(p)])) as unknown as Record<OAuthPlatform, OAuthProvider>;
  return {
    x: new XOAuth(env),
    instagram: new InstagramOAuth(env),
    tiktok: new TikTokOAuth(env),
    facebook: new FacebookOAuth(env),
    telegram: new TelegramOAuth(env),
    youtube: new YouTubeOAuth(env),
    github: new GitHubOAuth(env),
  };
}
