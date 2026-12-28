import { HANDLE_RULES, RESOLVER_PLATFORMS, normaliseHandle, type Platform } from '@okxmoney/shared';
import type { ProfileResolver, PublicProfile } from '../types';
import { hashInt, sha256Hex, sleep } from '../util';

export type ResolverPlatform = (typeof RESOLVER_PLATFORMS)[number];

/** Generated abstract art avatars (never real people). */
export function mockAvatarUrl(platform: Platform, handle: string): string {
  return `https://api.dicebear.com/9.x/glass/svg?seed=${encodeURIComponent(`${platform}-${handle}`)}`;
}

/** Stable fake platform user id. Exported so the seed and mock OAuth produce matching identities. */
export function mockPlatformUserId(platform: Platform, handle: string): string {
  return `${platform}_${sha256Hex(`${platform}:${normaliseHandle(handle)}`).slice(0, 12)}`;
}

interface Fixed { displayName: string; followerCount: number | null; verified: boolean }

/**
 * Hand-picked fixtures for the demo / seed names. A handle listed here only exists on the listed
 * platforms. `maria` exists on X and Instagram as two different people (handle collision demo).
 */
export const MOCK_PROFILE_FIXTURES: Record<string, Partial<Record<ResolverPlatform, Fixed>>> = {
  jordanlee: {
    x: { displayName: 'Jordan Lee', followerCount: 12400, verified: true },
    tiktok: { displayName: 'jordan ✦ lee', followerCount: 3100, verified: false },
    instagram: { displayName: 'Jordan L.', followerCount: 870, verified: false },
  },
  maria: {
    x: { displayName: 'Maria Santos', followerCount: 4820, verified: false },
    instagram: { displayName: 'Maria Okafor', followerCount: 1290, verified: false },
  },
  'maria.lopez': {
    tiktok: { displayName: 'Maria López', followerCount: 22800, verified: true },
    instagram: { displayName: 'Maria López', followerCount: 9100, verified: false },
  },
  tunde: {
    x: { displayName: 'Tunde Bakare', followerCount: 2210, verified: false },
    instagram: { displayName: 'Tunde B', followerCount: 640, verified: false },
    github: { displayName: 'Tunde Bakare', followerCount: 180, verified: false },
  },
  ada: {
    x: { displayName: 'Ada Obi', followerCount: 15300, verified: true },
    youtube: { displayName: 'Ada Builds', followerCount: 48200, verified: true },
    github: { displayName: 'Ada Obi', followerCount: 930, verified: false },
  },
  kofi: {
    tiktok: { displayName: 'Kofi Mensah', followerCount: 7600, verified: false },
    instagram: { displayName: 'kofi.m', followerCount: 2300, verified: false },
    telegram: { displayName: 'Kofi', followerCount: null, verified: false },
  },
  lena: {
    x: { displayName: 'Lena Park', followerCount: 980, verified: false },
    tiktok: { displayName: 'lena', followerCount: 41000, verified: true },
    youtube: { displayName: 'Lena Park', followerCount: 3300, verified: false },
  },
  devon: {
    x: { displayName: 'Devon Reid', followerCount: 560, verified: false },
    github: { displayName: 'Devon Reid', followerCount: 2400, verified: false },
    facebook: { displayName: 'Devon Reid', followerCount: 310, verified: false },
  },
};

function titleCase(handle: string): string {
  return handle
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w.replace(/\d+$/, ''))
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(' ') || handle;
}

/** Which ~3 platforms a generic handle "exists" on. Deterministic by hash of the handle. */
export function mockPlatformsFor(handle: string): ResolverPlatform[] {
  const h = normaliseHandle(handle);
  const fixed = MOCK_PROFILE_FIXTURES[h];
  if (fixed) return Object.keys(fixed) as ResolverPlatform[];
  const valid = RESOLVER_PLATFORMS.filter((p) => HANDLE_RULES[p].test(h));
  return [...valid].sort((a, b) => hashInt(`${a}|${h}`) - hashInt(`${b}|${h}`)).slice(0, 3);
}

/** Deterministic fake profile for (platform, handle), or null if it "doesn't exist" there. */
export function mockProfile(platform: ResolverPlatform, rawHandle: string): PublicProfile | null {
  const handle = normaliseHandle(rawHandle);
  if (!HANDLE_RULES[platform].test(handle)) return null;
  if (!mockPlatformsFor(handle).includes(platform)) return null;
  const fixed = MOCK_PROFILE_FIXTURES[handle]?.[platform];
  const seed = hashInt(`profile|${platform}|${handle}`);
  return {
    platform,
    platformUserId: mockPlatformUserId(platform, handle),
    handle,
    displayName: fixed?.displayName ?? titleCase(handle),
    avatarUrl: mockAvatarUrl(platform, handle),
    followerCount: fixed ? (fixed.followerCount ?? null) : platform === 'telegram' ? null : 20 + (seed % 48_000),
    verified: fixed?.verified ?? seed % 9 === 0,
  };
}

/**
 * Mock ProfileResolver. Rules (see AGENTS_BRIEF):
 * - handle ending in `.fail` -> throws
 * - handle ending in `.slow` -> sleeps 3s (honours AbortSignal), then resolves normally
 * - otherwise deterministic profile (or null) from `mockProfile`
 */
export class MockProfileResolver implements ProfileResolver {
  readonly mode = 'mock' as const;
  readonly name: string;
  constructor(readonly platform: ResolverPlatform, private readonly slowMs = 3000) {
    this.name = `resolver-${platform}`;
  }

  async resolve(rawHandle: string, signal?: AbortSignal): Promise<PublicProfile | null> {
    const handle = normaliseHandle(rawHandle);
    if (handle.endsWith('.fail')) throw new Error(`mock ${this.platform} resolver failure for test handle`);
    if (handle.endsWith('.slow')) {
      await sleep(this.slowMs, signal);
      return mockProfile(this.platform, handle.slice(0, -'.slow'.length));
    }
    if (signal?.aborted) return null;
    return mockProfile(this.platform, handle);
  }
}
