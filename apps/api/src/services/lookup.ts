/**
 * Username lookup (the "magic moment").
 *  parse → Okxmoney users first (indexed Identity) → public resolvers in parallel (1.8s each, 2.5s cap)
 *  → dedupe (Okxmoney identity merged with the same platform+handle public match) → rank → cache 10 min.
 * One slow or failing provider never fails the lookup; it is listed in `failedProviders`.
 */
import { prisma } from '@okxmoney/db';
import { HANDLE_RULES, LOOKUP, normaliseHandle, parseLookupQuery, profileUrl, type LookupResponse, type Platform, type ProfileMatch } from '@okxmoney/shared';
import type { ProfileResolver, PublicProfile } from '@okxmoney/providers';
import { AppError } from '../lib/errors';
import { isProvenIdentity } from '../lib/identity';
import { hitCounter, redis as defaultRedis, type RedisLike } from '../lib/redis';

export interface OkxmoneyIdentityRow {
  userId: string;
  platform: Platform;
  platformUserId: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  followerCount: number | null;
  verified: boolean;
}

export interface LookupDeps {
  resolvers: ProfileResolver[];
  findOkxmoneyIdentities: (q: { handle: string; platform?: Platform }) => Promise<OkxmoneyIdentityRow[]>;
  findOkxmoneyUserByHandle: (handle: string) => Promise<OkxmoneyIdentityRow | null>;
  cache: RedisLike;
  providerTimeoutMs: number;
  globalTimeoutMs: number;
  perUserPerMinute: number;
}

export async function prismaFindOkxmoneyIdentities(q: { handle: string; platform?: Platform }): Promise<OkxmoneyIdentityRow[]> {
  const rows = await prisma.identity.findMany({
    where: { handleNormalised: q.handle, platform: q.platform ?? { not: 'whatsapp' }, user: { status: { not: 'DELETED' } } },
    orderBy: { createdAt: 'desc' },
    take: 20,
  });
  return rows.filter((r) => isProvenIdentity(r.platform, r.platformUserId)).map((r) => ({ userId: r.userId, platform: r.platform as Platform, platformUserId: r.platformUserId, handle: r.handle, displayName: r.displayName, avatarUrl: r.avatarUrl, followerCount: r.followerCount, verified: r.verified }));
}

export async function prismaFindOkxmoneyUser(handle: string): Promise<OkxmoneyIdentityRow | null> {
  const u = await prisma.user.findUnique({ where: { primaryHandle: handle }, include: { identities: { where: { isPrimary: true }, take: 1 } } });
  if (!u || u.status === 'DELETED') return null;
  const primary = u.identities[0];
  return { userId: u.id, platform: 'okxmoney', platformUserId: u.id, handle: u.primaryHandle, displayName: u.displayName, avatarUrl: u.avatarUrl, followerCount: primary?.followerCount ?? null, verified: true };
}

async function defaultDeps(): Promise<LookupDeps> {
  const { providers } = await import('../lib/providers');
  return {
    resolvers: providers.resolvers,
    findOkxmoneyIdentities: prismaFindOkxmoneyIdentities,
    findOkxmoneyUserByHandle: prismaFindOkxmoneyUser,
    cache: defaultRedis,
    providerTimeoutMs: LOOKUP.providerTimeoutMs,
    globalTimeoutMs: LOOKUP.globalTimeoutMs,
    perUserPerMinute: LOOKUP.perUserPerMinute,
  };
}

export function matchId(platform: string, platformUserId: string | null | undefined, handle: string): string {
  return `${platform}:${platformUserId ?? handle}`;
}

function fromIdentity(i: OkxmoneyIdentityRow): ProfileMatch {
  return {
    id: matchId(i.platform, i.platformUserId, i.handle),
    platform: i.platform,
    platformUserId: i.platformUserId,
    handle: i.handle,
    displayName: i.displayName,
    avatarUrl: i.avatarUrl,
    followerCount: i.followerCount,
    verified: true, // Okxmoney users get the verified tick
    onOkxmoney: true,
    okxmoneyUserId: i.userId,
  };
}

function fromPublic(p: PublicProfile): ProfileMatch {
  return {
    id: matchId(p.platform, p.platformUserId ?? null, normaliseHandle(p.handle)),
    platform: p.platform as Platform,
    platformUserId: p.platformUserId ?? null,
    handle: normaliseHandle(p.handle),
    displayName: p.displayName,
    avatarUrl: p.avatarUrl,
    followerCount: p.followerCount ?? null,
    verified: p.verified ?? false,
    onOkxmoney: false,
    okxmoneyUserId: null,
  };
}

/** Merge Okxmoney identities with public results; same platform + handle appear once (Okxmoney wins). */
export function dedupeMatches(okxmoney: ProfileMatch[], publicMatches: ProfileMatch[]): ProfileMatch[] {
  const byKey = new Map<string, ProfileMatch>();
  const key = (m: ProfileMatch) => `${m.platform}:${normaliseHandle(m.handle)}`;
  for (const m of okxmoney) if (!byKey.has(key(m))) byKey.set(key(m), m);
  for (const p of publicMatches) {
    const k = key(p);
    const ex = byKey.get(k);
    if (!ex) {
      byKey.set(k, p);
      continue;
    }
    if (ex.onOkxmoney) {
      byKey.set(k, { ...ex, avatarUrl: ex.avatarUrl ?? p.avatarUrl, followerCount: ex.followerCount ?? p.followerCount, displayName: ex.displayName || p.displayName });
    }
  }
  return [...byKey.values()];
}

/** Okxmoney users first, then verified, then follower count. Stable for ties. */
export function rankMatches(matches: ProfileMatch[]): ProfileMatch[] {
  return matches
    .map((m, i) => ({ m, i }))
    .sort((a, b) => {
      if (a.m.onOkxmoney !== b.m.onOkxmoney) return a.m.onOkxmoney ? -1 : 1;
      if (a.m.verified !== b.m.verified) return a.m.verified ? -1 : 1;
      const fa = a.m.followerCount ?? -1;
      const fb = b.m.followerCount ?? -1;
      if (fa !== fb) return fb - fa;
      return a.i - b.i;
    })
    .map((x) => x.m);
}

export function unconfirmedMatch(platform: Platform, handle: string): ProfileMatch {
  return {
    id: matchId(platform, null, handle), platform, platformUserId: null, handle, displayName: `@${handle}`,
    avatarUrl: null, followerCount: null, verified: false, onOkxmoney: false, okxmoneyUserId: null,
    unconfirmed: true, profileUrl: profileUrl(platform, handle),
  };
}

const TIMEOUT = Symbol('timeout');

/** Run all resolvers in parallel with a per-provider and a global timeout. */
export async function runResolvers(resolvers: ProfileResolver[], handle: string, perMs: number, globalMs: number): Promise<{ found: PublicProfile[]; failed: Platform[] }> {
  const found: PublicProfile[] = [];
  const failed = new Set<Platform>();
  const pending = new Set<Platform>(resolvers.map((r) => r.platform));
  const tasks = resolvers.map(async (r) => {
    const ac = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<typeof TIMEOUT>((resolve) => {
      timer = setTimeout(() => {
        ac.abort();
        resolve(TIMEOUT);
      }, perMs);
    });
    try {
      const res = await Promise.race([r.resolve(handle, ac.signal), timeout]);
      if (res === TIMEOUT) failed.add(r.platform);
      else if (res) found.push(res);
    } catch {
      failed.add(r.platform);
    } finally {
      clearTimeout(timer);
      pending.delete(r.platform);
    }
  });
  let globalTimer: NodeJS.Timeout | undefined;
  await Promise.race([Promise.all(tasks), new Promise<void>((resolve) => (globalTimer = setTimeout(resolve, globalMs)))]);
  clearTimeout(globalTimer);
  for (const p of pending) failed.add(p);
  return { found: found.filter((f) => !failed.has(f.platform as Platform)), failed: [...failed] };
}

export async function lookup(query: string, opts: { userId?: string; rateKey?: string; deps?: Partial<LookupDeps> } = {}): Promise<LookupResponse> {
  const d = opts.deps ?? {};
  const complete = Boolean(d.resolvers && d.findOkxmoneyIdentities && d.findOkxmoneyUserByHandle && d.cache);
  const numbers = { providerTimeoutMs: LOOKUP.providerTimeoutMs, globalTimeoutMs: LOOKUP.globalTimeoutMs, perUserPerMinute: LOOKUP.perUserPerMinute };
  const deps = { ...numbers, ...(complete ? {} : await defaultDeps()), ...d } as LookupDeps;
  const rateKey = opts.rateKey ?? opts.userId;
  if (rateKey) {
    const n = await hitCounter(`rl:lookup:${rateKey}:${Math.floor(Date.now() / 60000)}`, 60, deps.cache);
    if (n > deps.perUserPerMinute) throw new AppError(429, 'rate_limited', 'Too many lookups. Wait a moment and try again.');
  }
  const parsed = parseLookupQuery(query);
  const base = { query, failedProviders: [] as Platform[], phone: null as string | null, cached: false };
  if (parsed.kind === 'invalid') return { ...base, kind: 'invalid', matches: [] };
  if (parsed.kind === 'phone') return { ...base, kind: 'phone', matches: [], phone: parsed.phone };

  const cacheKey = `lookup:v2:${parsed.kind}:${parsed.kind === 'profile' ? parsed.platform : ''}:${parsed.handle}`;
  const hit = await deps.cache.get(cacheKey);
  if (hit) {
    const c = JSON.parse(hit) as LookupResponse;
    return { ...c, query, cached: true };
  }

  let result: LookupResponse;
  if (parsed.kind === 'okxmoney') {
    const u = await deps.findOkxmoneyUserByHandle(parsed.handle);
    result = { ...base, kind: 'okxmoney', matches: u ? [fromIdentity(u)] : [] };
  } else {
    const handle = parsed.handle;
    const platform = parsed.kind === 'profile' ? parsed.platform : undefined;
    const resolvers = deps.resolvers.filter((r) => {
      if (platform) return r.platform === platform;
      const rule = HANDLE_RULES[r.platform as keyof typeof HANDLE_RULES];
      return rule ? rule.test(handle) : true;
    });
    const [okxmoneyRows, pub] = await Promise.all([deps.findOkxmoneyIdentities({ handle, platform }), runResolvers(resolvers, handle, deps.providerTimeoutMs, deps.globalTimeoutMs)]);
    const known = rankMatches(dedupeMatches(okxmoneyRows.map(fromIdentity), pub.found.map(fromPublic)));
    // Platforms we cannot look up (or X when it is down or out of credit): still offer the handle, marked unconfirmed, so it can be paid.
    const have = new Set(known.map((m) => m.platform));
    const unconfirmed = resolvers
      .filter((r) => ((r as { canConfirm?: boolean }).canConfirm === false || (r.platform === 'x' && pub.failed.includes('x'))) && !have.has(r.platform))
      .map((r) => unconfirmedMatch(r.platform, handle));
    const matches = [...known, ...unconfirmed];
    result = { ...base, kind: parsed.kind, matches, failedProviders: pub.failed };
  }
  // Partial results are not cached, so "Couldn't check TikTok · Retry" can actually retry.
  if (result.failedProviders.length === 0) await deps.cache.set(cacheKey, JSON.stringify(result), 'EX', LOOKUP.cacheTtlSeconds);
  return result;
}
