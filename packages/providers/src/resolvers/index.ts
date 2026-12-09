import { RESOLVER_PLATFORMS } from '@smoney/shared';
import type { ProfileResolver } from '../types';
import type { EnvBag } from '../util';
import { MockProfileResolver } from './mock';
import { DisabledProfileResolver, GitHubProfileResolver, XProfileResolver, YouTubeProfileResolver } from './real';

export * from './mock';
export * from './real';

/** One resolver per platform in RESOLVER_PLATFORMS order: x, tiktok, instagram, telegram, youtube, facebook, github. */
export function createResolvers(env: EnvBag, paper: boolean): ProfileResolver[] {
  return RESOLVER_PLATFORMS.map((p): ProfileResolver => {
    if (paper) return new MockProfileResolver(p);
    switch (p) {
      case 'x': return new XProfileResolver(env);
      case 'youtube': return new YouTubeProfileResolver(env);
      case 'github': return new GitHubProfileResolver(env);
      default: return new DisabledProfileResolver(p);
    }
  });
}
