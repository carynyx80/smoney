/**
 * Which mode a database belongs to. A paper-mode database (test balances) must never be served as
 * mainnet, and a mainnet database must never get the paper demo seed. See prisma/mode-guard.ts.
 */
import type { PrismaClient } from '@prisma/client';

export type DbMode = 'paper' | 'mainnet';
export const DB_MODE_KEY = 'db_mode';
export const WIPE_CONFIRM_PHRASE = 'wipe-paper-data';

export function wantedMode(env: Record<string, string | undefined> = process.env): DbMode {
  const v = (env.PAPER_MODE ?? 'true').trim().toLowerCase();
  return ['false', '0', 'no', 'off'].includes(v) ? 'mainnet' : 'paper';
}

/** Stored mode; a database with users but no marker predates the marker and is paper. Null = empty database. */
export async function readDbMode(db: PrismaClient): Promise<DbMode | null> {
  const row = await db.systemSetting.findUnique({ where: { key: DB_MODE_KEY } });
  if (row) return row.value === 'mainnet' ? 'mainnet' : 'paper';
  return (await db.user.count()) > 0 ? 'paper' : null;
}

export async function setDbMode(db: PrismaClient, mode: DbMode): Promise<void> {
  await db.systemSetting.upsert({ where: { key: DB_MODE_KEY }, update: { value: mode }, create: { key: DB_MODE_KEY, value: mode } });
}

/** Delete every row of every app table (schema and migrations stay). */
export async function wipeAppData(db: PrismaClient): Promise<number> {
  const tables = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename NOT IN ('_prisma_migrations', 'SystemSetting')`;
  if (tables.length) await db.$executeRawUnsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t.tablename.replace(/"/g, '')}"`).join(', ')} CASCADE`);
  return tables.length;
}
