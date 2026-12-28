import { RESOLVER_PLATFORMS } from '@okxmoney/shared';
import type { ProfileResolver } from '../types';
import type { EnvBag } from '../util';
import { MockProfileResolver } from './mock';
import { DisabledProfileResolver, GitHubProfileResolver, XProfileResolver, YouTubeProfileResolver } from './real';
import { envStr } from '../util';

export * from './mock';
export * from './real';

/** One resolver per platform in RESOLVER_PLATFORMS order: x, tiktok, instagram, telegram, youtube, facebook, github. */
export function createResolvers(env: EnvBag, paper: boolean): ProfileResolver[] {
  return RESOLVER_PLATFORMS.map((p): ProfileResolver => {
    // The test-money app uses the real X as soon as its key is set; other platforms stay simulated.
    if (paper && !(p === 'x' && envStr(env, 'X_BEARER_TOKEN'))) return new MockProfileResolver(p);
    switch (p) {
      case 'x': return envStr(env, 'X_BEARER_TOKEN') ? new XProfileResolver(env) : new DisabledProfileResolver(p);
      case 'youtube': return envStr(env, 'YOUTUBE_API_KEY') ? new YouTubeProfileResolver(env) : new DisabledProfileResolver(p);
      case 'github': return new GitHubProfileResolver(env);
      default: return new DisabledProfileResolver(p);
    }
  });
}
