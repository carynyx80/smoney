import { describe, expect, it, vi } from 'vitest';
import { isValidHandleFor, normaliseHandle, parseLookupQuery, type Platform, type ProfileMatch } from '@smoney/shared';
import type { ProfileResolver, PublicProfile } from '@smoney/providers';
import { MemoryRedis } from '../lib/redis';
import { dedupeMatches, lookup, rankMatches, runResolvers, type LookupDeps, type SmoneyIdentityRow } from './lookup';

describe('lookup query parsing', () => {
  it.each([
    ['x.com/jordanlee', 'x', 'jordanlee'],
    ['https://twitter.com/JordanLee?s=20', 'x', 'jordanlee'],
    ['https://www.tiktok.com/@maria.lopez', 'tiktok', 'maria.lopez'],
    ['instagram.com/maria/', 'instagram', 'maria'],
    ['https://facebook.com/devon.park', 'facebook', 'devon.park'],
    ['t.me/tunde_b', 'telegram', 'tunde_b'],
    ['https://youtube.com/@lenamakes', 'youtube', 'lenamakes'],
    ['github.com/ada', 'github', 'ada'],
  ])('%s → %s:%s', (q, platform, handle) => {
    expect(parseLookupQuery(q)).toEqual({ kind: 'profile', platform, handle });
  });

  it('phones and wa.me links become WhatsApp targets', () => {
    expect(parseLookupQuery('https://wa.me/2348012345678')).toEqual({ kind: 'phone', phone: '+2348012345678' });
    expect(parseLookupQuery('+234 801 234 5678')).toEqual({ kind: 'phone', phone: '+2348012345678' });
    expect(parseLookupQuery('api.whatsapp.com/send?phone=447700900123')).toEqual({ kind: 'phone', phone: '+447700900123' });
  });

  it.each(['okxmoney.ink', 'www.okxmoney.ink', 'smoney.work', 'www.smoney.work', 'smoney.app'])('pay links on %s resolve, including links shared before the rename', (host) => {
    for (const q of [`${host}/@JordanLee`, `https://${host}/@JordanLee`]) expect(parseLookupQuery(q)).toEqual({ kind: 'smoney', handle: 'jordanlee' });
    expect(parseLookupQuery(`https://${host}.example.com/@JordanLee`).kind).toBe('invalid');
  });

  it('smoney links resolve directly; bare handles are normalised; junk is rejected', () => {
    expect(parseLookupQuery('okxmoney.ink/@JordanLee')).toEqual({ kind: 'smoney', handle: 'jordanlee' });
    expect(parseLookupQuery('https://www.okxmoney.ink/@JordanLee')).toEqual({ kind: 'smoney', handle: 'jordanlee' });
    expect(parseLookupQuery('  @JordanLee ')).toEqual({ kind: 'handle', handle: 'jordanlee' });
    expect(normaliseHandle('@@Maria')).toBe('maria');
    expect(parseLookupQuery('').kind).toBe('invalid');
    expect(parseLookupQuery('no spaces allowed').kind).toBe('invalid');
    expect(parseLookupQuery('https://example.com/someone').kind).toBe('invalid');
    expect(parseLookupQuery('x.com/home').kind).toBe('invalid');
    expect(isValidHandleFor('x', 'this_is_way_too_long_for_x')).toBe(false);
    expect(isValidHandleFor('instagram', 'maria.lopez')).toBe(true);
  });
});

function resolver(platform: Platform, impl: (handle: string, signal?: AbortSignal) => Promise<PublicProfile | null>): ProfileResolver {
  return { name: `fake-${platform}`, mode: 'mock', platform, resolve: vi.fn(impl) } as ProfileResolver;
}
const profile = (platform: Platform, handle: string, followers: number, verified = false): PublicProfile => ({ platform, platformUserId: `${platform}_${handle}`, handle, displayName: `${handle} on ${platform}`, avatarUrl: `https://api.dicebear.com/9.x/glass/svg?seed=${platform}-${handle}`, followerCount: followers, verified });

function deps(over: Partial<LookupDeps> = {}): LookupDeps {
  return {
    resolvers: [],
    findSmoneyIdentities: async () => [],
    findSmoneyUserByHandle: async () => null,
    cache: new MemoryRedis(),
    providerTimeoutMs: 100,
    globalTimeoutMs: 200,
    perUserPerMinute: 30,
    ...over,
  };
}

const jordan: SmoneyIdentityRow = { userId: 'user_jordan', platform: 'x', platformUserId: 'x_jordanlee', handle: 'jordanlee', displayName: 'Jordan Lee', avatarUrl: null, followerCount: null, verified: false };

describe('lookup engine', () => {
  it('Okxmoney users first, then verified, then followers; dedupes the Okxmoney identity with its public profile', async () => {
    const d = deps({
      findSmoneyIdentities: async () => [jordan],
      resolvers: [
        resolver('x', async (h) => profile('x', h, 12400)),
        resolver('tiktok', async (h) => profile('tiktok', h, 3100)),
        resolver('instagram', async (h) => profile('instagram', h, 870, true)),
      ],
    });
    const r = await lookup('jordanlee', { deps: d });
    expect(r.kind).toBe('handle');
    expect(r.matches.map((m) => `${m.platform}:${m.onSmoney}`)).toEqual(['x:true', 'instagram:false', 'tiktok:false']);
    expect(r.matches).toHaveLength(3);
    // merged: Okxmoney row kept, public followers/avatar filled in
    expect(r.matches[0]).toMatchObject({ smoneyUserId: 'user_jordan', followerCount: 12400, verified: true });
    expect(r.matches[0]!.avatarUrl).toContain('dicebear');
    expect(r.failedProviders).toEqual([]);
  });

  it('one match vs many matches', async () => {
    const one = await lookup('github.com/ada', { deps: deps({ resolvers: [resolver('github', async (h) => profile('github', h, 640)), resolver('x', async (h) => profile('x', h, 1))] }) });
    expect(one.kind).toBe('profile');
    expect(one.matches).toHaveLength(1);
    expect(one.matches[0]!.platform).toBe('github');
    const many = await lookup('maria', { deps: deps({ resolvers: [resolver('x', async (h) => profile('x', h, 2300)), resolver('instagram', async (h) => profile('instagram', h, 48100))] }) });
    expect(many.matches.map((m) => m.platform)).toEqual(['instagram', 'x']); // by followers
  });

  it('a throwing or slow provider is isolated and reported; the rest still return', async () => {
    const d = deps({
      resolvers: [
        resolver('x', async (h) => profile('x', h, 10)),
        resolver('tiktok', async () => {
          throw new Error('boom');
        }),
        resolver('instagram', (_h, signal) => new Promise((res) => {
          const t = setTimeout(() => res(profile('instagram', 'late', 1)), 5000);
          signal?.addEventListener('abort', () => clearTimeout(t));
        })),
      ],
    });
    const started = Date.now();
    const r = await lookup('someone', { deps: d });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(r.matches.map((m) => m.platform)).toEqual(['x']);
    expect(r.failedProviders.sort()).toEqual(['instagram', 'tiktok']);
  });

  it('global cap stops waiting even if per-provider timeouts are long', async () => {
    const never = resolver('x', () => new Promise(() => undefined));
    const res = await runResolvers([never], 'abc', 300, 50);
    expect(res.failed).toEqual(['x']);
    expect(res.found).toEqual([]);
  });

  it('caches full results for 10 minutes and does not re-query providers', async () => {
    const x = resolver('x', async (h) => profile('x', h, 5));
    const d = deps({ resolvers: [x] });
    const a = await lookup('cached_user', { deps: d });
    const b = await lookup('@Cached_User', { deps: d });
    expect(a.cached).toBe(false);
    expect(b.cached).toBe(true);
    expect(b.matches).toEqual(a.matches);
    expect(x.resolve).toHaveBeenCalledTimes(1);
  });

  it('does not cache partial results (so retry works)', async () => {
    let fail = true;
    const tk = resolver('tiktok', async (h) => {
      if (fail) throw new Error('down');
      return profile('tiktok', h, 1);
    });
    const d = deps({ resolvers: [tk] });
    expect((await lookup('retry_me', { deps: d })).failedProviders).toEqual(['tiktok']);
    fail = false;
    const again = await lookup('retry_me', { deps: d });
    expect(again.cached).toBe(false);
    expect(again.matches).toHaveLength(1);
  });

  it('rate limits at 30 lookups per minute per user', async () => {
    const d = deps();
    for (let i = 0; i < 30; i++) await lookup(`user${i}`, { userId: 'u1', deps: d });
    await expect(lookup('user31', { userId: 'u1', deps: d })).rejects.toMatchObject({ status: 429, code: 'rate_limited' });
    await expect(lookup('user31', { userId: 'u2', deps: d })).resolves.toBeTruthy();
  });

  it('phone → kind phone with no profiles; smoney link → direct; invalid → empty', async () => {
    const x = resolver('x', async (h) => profile('x', h, 1));
    const phone = await lookup('wa.me/2348012345678', { deps: deps({ resolvers: [x] }) });
    expect(phone).toMatchObject({ kind: 'phone', phone: '+2348012345678', matches: [] });
    expect(x.resolve).not.toHaveBeenCalled();
    const sm = await lookup('okxmoney.ink/@jordanlee', { deps: deps({ resolvers: [x], findSmoneyUserByHandle: async () => ({ ...jordan, platform: 'smoney', platformUserId: 'user_jordan', verified: true }) }) });
    expect(sm.kind).toBe('smoney');
    expect(sm.matches).toHaveLength(1);
    expect(sm.matches[0]!.onSmoney).toBe(true);
    expect((await lookup('!!!', { deps: deps() })).kind).toBe('invalid');
  });

  it('only queries resolvers whose handle rules accept the handle', async () => {
    const x = resolver('x', async (h) => profile('x', h, 1));
    const ig = resolver('instagram', async (h) => profile('instagram', h, 1));
    await lookup('maria.lopez', { deps: deps({ resolvers: [x, ig] }) }); // dots are invalid on X
    expect(x.resolve).not.toHaveBeenCalled();
    expect(ig.resolve).toHaveBeenCalledTimes(1);
  });

  it('dedupe/rank helpers', () => {
    const m = (p: Partial<ProfileMatch>): ProfileMatch => ({ id: 'i', platform: 'x', platformUserId: null, handle: 'h', displayName: 'd', avatarUrl: null, followerCount: null, verified: false, onSmoney: false, smoneyUserId: null, ...p });
    const merged = dedupeMatches([m({ platform: 'x', handle: 'john', onSmoney: true, smoneyUserId: 'u' })], [m({ platform: 'x', handle: 'john', followerCount: 9 }), m({ platform: 'tiktok', handle: 'john' })]);
    expect(merged).toHaveLength(2); // same handle on different platforms = different people
    expect(merged[0]).toMatchObject({ onSmoney: true, followerCount: 9 });
    const ranked = rankMatches([m({ handle: 'a', followerCount: 5 }), m({ handle: 'b', verified: true, followerCount: 1 }), m({ handle: 'c', onSmoney: true }), m({ handle: 'd', followerCount: 50 })]);
    expect(ranked.map((r) => r.handle)).toEqual(['c', 'b', 'd', 'a']);
  });
});

describe('unconfirmed platforms', () => {
  it('offers a handle on platforms that cannot be looked up, after real matches', async () => {
    const disabled = (p: Platform) => ({ ...resolver(p, async () => null), canConfirm: false }) as unknown as ProfileResolver;
    const res = await lookup('maria.lopez', { deps: deps({ resolvers: [disabled('instagram'), disabled('tiktok'), resolver('github', async () => null)] }) });
    const ig = res.matches.find((m) => m.platform === 'instagram')!;
    expect(ig.unconfirmed).toBe(true);
    expect(ig.profileUrl).toBe('https://www.instagram.com/maria.lopez/');
    expect(res.matches.map((m) => m.platform)).toEqual(['instagram', 'tiktok']);
  });

  it('does not add an unconfirmed card when someone on Okxmoney already has that handle there', async () => {
    const disabled = { ...resolver('x', async () => null), canConfirm: false } as unknown as ProfileResolver;
    const res = await lookup('jordanlee', { deps: deps({ resolvers: [disabled], findSmoneyIdentities: async () => [jordan] }) });
    expect(res.matches).toHaveLength(1);
    expect(res.matches[0]!.onSmoney).toBe(true);
  });
});
