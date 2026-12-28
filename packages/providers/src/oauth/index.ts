import type { OAuthProvider } from '../types';
import { envStr, type EnvBag } from '../util';
import { MockOAuthProvider, OAUTH_PLATFORMS, type OAuthPlatform } from './mock';
import { FacebookOAuth, GitHubOAuth, InstagramOAuth, TelegramOAuth, TikTokOAuth, XOAuth, YouTubeOAuth } from './real';

export * from './mock';
export * from './real';

/** Real "Log in with X" is available, in the test-money app too. */
export function xLoginConfigured(env: EnvBag): boolean {
  return Boolean(envStr(env, 'X_CLIENT_ID') && envStr(env, 'X_CLIENT_SECRET'));
}

export function createOAuth(env: EnvBag, paper: boolean): Record<OAuthPlatform, OAuthProvider> {
  if (paper) {
    const mocks = Object.fromEntries(OAUTH_PLATFORMS.map((p) => [p, new MockOAuthProvider(p)])) as unknown as Record<OAuthPlatform, OAuthProvider>;
    return xLoginConfigured(env) ? { ...mocks, x: new XOAuth(env) } : mocks;
  }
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
