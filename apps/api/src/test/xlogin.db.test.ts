/** Real "Log in with X" in the test-money app, against a stubbed X. Needs Postgres (skipped without DATABASE_URL). */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';

const hasDb = Boolean(process.env.DATABASE_URL);
const xid = String(Date.now());
const handle = `xt${xid.slice(-9)}`;

describe.skipIf(!hasDb)('X login (paper mode)', () => {
  let app: FastifyInstance;
  let db: typeof import('@okxmoney/db');
  const realFetch = globalThis.fetch;

  beforeAll(async () => {
    Object.assign(process.env, { PAPER_MODE: 'true', X_CLIENT_ID: 'id', X_CLIENT_SECRET: 'secret', X_BEARER_TOKEN: 'bearer' });
    delete process.env.ALLOW_DEMO_LOGIN;
    vi.stubGlobal('fetch', vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url instanceof Request ? url.url : url);
      const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } });
      if (u.includes('api.x.com/2/oauth2/token')) return json({ access_token: 'tok' });
      if (u.includes('api.x.com/2/users/me')) return json({ data: { id: xid, username: handle, name: 'X Tester' } });
      if (u.includes('api.x.com')) return json({ title: 'CreditsDepleted' }, 402);
      return realFetch(url as string, init);
    }));
    db = await import('@okxmoney/db');
    app = await (await import('../server')).buildServer({ logger: false });
  });
  afterAll(async () => { await app?.close(); vi.unstubAllGlobals(); await db?.prisma.$disconnect(); });

  const start = async () => {
    const r = await app.inject({ url: '/v1/auth/x/start?redirect=/app' });
    const to = new URL(r.headers.location as string);
    return { to, state: to.searchParams.get('state')!, cookie: r.cookies.find((c) => c.name === 'sm_oauth')! };
  };
  const finish = (state: string, cookie?: string) => app.inject({ url: `/v1/auth/x/callback?code=c&state=${state}`, cookies: cookie ? { sm_oauth: cookie } : {} });

  it('sends the user to X with PKCE and the site callback', async () => {
    const { to, cookie } = await start();
    expect(to.origin + to.pathname).toBe('https://x.com/i/oauth2/authorize');
    expect(to.searchParams.get('code_challenge_method')).toBe('S256');
    expect(to.searchParams.get('redirect_uri')).toMatch(/\/v1\/auth\/x\/callback$/);
    expect(cookie.httpOnly).toBe(true);
  });

  it('refuses to finish in a browser that did not start it', async () => {
    const { state } = await start();
    const other = await start();
    for (const c of [undefined, other.cookie.value]) {
      const r = await finish(state, c);
      expect(r.headers.location).toContain('error=different_browser');
      expect(r.cookies.some((k) => k.name === 'sm_at' && k.value)).toBe(false);
    }
  });

  it('signs in, gives $500 test money once, and cannot be replayed', async () => {
    const { getUserBalance } = await import('../services/ledger');
    const a = await start();
    const r = await finish(a.state, a.cookie.value);
    expect(r.headers.location).toMatch(/\/app$/);
    expect(r.cookies.some((c) => c.name === 'sm_at' && c.value)).toBe(true);
    const ident = await db.prisma.identity.findUniqueOrThrow({ where: { platform_platformUserId: { platform: 'x', platformUserId: xid } } });
    expect(await getUserBalance(ident.userId)).toBe(500_000_000n);
    expect((await finish(a.state, a.cookie.value)).headers.location).toContain('error=expired');
    const b = await start();
    await finish(b.state, b.cookie.value);
    expect(await getUserBalance(ident.userId)).toBe(500_000_000n);
  });

  it('ignores unproven X handles from before, and still offers a handle when X is out of credit', async () => {
    const users = await import('../services/users');
    const { lookup } = await import('../services/lookup');
    const { resolveRecipient } = await import('../services/payments');
    const fake = `fk${xid.slice(-9)}`;
    await db.prisma.$transaction((tx) => users.createUserWithIdentity(tx, { platform: 'x', platformUserId: `mock-x-${fake}`, handle: fake, displayName: fake, avatarUrl: null }));
    expect((await resolveRecipient(db.prisma, { platform: 'x', handle: fake })).userId).toBeNull();
    expect((await resolveRecipient(db.prisma, { platform: 'x', handle })).userId).toBeTruthy();
    const x = (await lookup(fake)).matches.find((m) => m.platform === 'x');
    expect(x).toMatchObject({ unconfirmed: true, onOkxmoney: false });
  });
});
