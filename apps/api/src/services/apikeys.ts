/** Developer API keys: `sm_test_…` (sandbox ledger) / `sm_live_…`. Only sha256 is stored; shown once. */
import { prisma, type LedgerMode } from '@okxmoney/db';
import { API_SCOPES, type ApiScope } from '@okxmoney/shared';
import { audit } from '../lib/audit';
import { AppError, notFound } from '../lib/errors';
import { randomToken, sha256 } from '../lib/crypto';

export function generateApiKey(mode: LedgerMode): { key: string; prefix: string; keyHash: string } {
  const key = `${mode === 'SANDBOX' ? 'sm_test_' : 'sm_live_'}${randomToken(24)}`;
  return { key, prefix: key.slice(0, 12), keyHash: sha256(key) };
}

export function serializeApiKey(k: { id: string; name: string; prefix: string; scopes: string[]; mode: LedgerMode; lastUsedAt: Date | null; revokedAt: Date | null; usageCount: number; createdAt: Date }) {
  return { id: k.id, name: k.name, prefix: k.prefix, scopes: k.scopes, mode: k.mode === 'SANDBOX' ? 'test' : 'live', lastUsedAt: k.lastUsedAt?.toISOString() ?? null, revokedAt: k.revokedAt?.toISOString() ?? null, usageCount: k.usageCount, createdAt: k.createdAt.toISOString() };
}

export async function createApiKey(userId: string, input: { name: string; scopes: ApiScope[]; mode: 'test' | 'live' }, ip?: string) {
  const scopes = Array.from(new Set(input.scopes.filter((s) => (API_SCOPES as readonly string[]).includes(s))));
  if (!scopes.length) throw new AppError(400, 'validation_error', 'Pick at least one scope.');
  const active = await prisma.apiKey.count({ where: { userId, revokedAt: null } });
  if (active >= 20) throw new AppError(400, 'limit_reached', 'You can have up to 20 active keys.');
  const mode: LedgerMode = input.mode === 'live' ? 'LIVE' : 'SANDBOX';
  const g = generateApiKey(mode);
  const row = await prisma.apiKey.create({ data: { userId, name: input.name, prefix: g.prefix, keyHash: g.keyHash, scopes, mode } });
  await audit({ actorId: userId, action: 'apikey.create', target: row.id, after: { name: input.name, scopes, mode }, ip });
  return { ...serializeApiKey(row), key: g.key };
}

export async function listApiKeys(userId: string) {
  const rows = await prisma.apiKey.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
  return rows.map(serializeApiKey);
}

export async function revokeApiKey(userId: string, id: string, ip?: string) {
  const k = await prisma.apiKey.findFirst({ where: { id, userId } });
  if (!k) throw notFound('API key');
  const row = await prisma.apiKey.update({ where: { id }, data: { revokedAt: k.revokedAt ?? new Date() } });
  await audit({ actorId: userId, action: 'apikey.revoke', target: id, ip });
  return serializeApiKey(row);
}
