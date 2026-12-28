import { prisma, type Prisma } from '@okxmoney/db';
import { toJsonSafe } from './json';

export interface AuditInput {
  actorId?: string | null;
  action: string;
  target?: string | null;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

/** Append-only audit trail. Never throws (an audit failure must not break the request), but logs. */
export async function audit(input: AuditInput, db: Pick<Prisma.TransactionClient, 'auditLog'> = prisma): Promise<void> {
  try {
    await db.auditLog.create({
      data: {
        actorId: input.actorId ?? null,
        action: input.action,
        target: input.target ?? null,
        reason: input.reason ?? null,
        before: input.before === undefined ? undefined : (toJsonSafe(input.before) as Prisma.InputJsonValue),
        after: input.after === undefined ? undefined : (toJsonSafe(input.after) as Prisma.InputJsonValue),
        ip: input.ip ?? null,
      },
    });
  } catch (err) {
    console.error('[audit] failed to write audit log for', input.action, (err as Error).message);
  }
}
