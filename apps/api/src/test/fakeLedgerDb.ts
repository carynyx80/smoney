/**
 * Minimal in-memory stand-in for the Prisma TransactionClient surface used by services/ledger.ts.
 * Lets the ledger rules run in tests without Postgres. (Row locking is a no-op here; real
 * concurrency is covered by the DB-backed integration tests.)
 */
import type { Tx } from '../services/ledger';

interface Acct { id: string; type: string; mode: string; userId: string | null; balance: bigint; allowNegative: boolean; createdAt: Date }
interface Entry { id: string; transactionId: string; accountId: string; amount: bigint; direction: 'DEBIT' | 'CREDIT'; createdAt: Date }
interface LTx { id: string; type: string; mode: string; idempotencyKey: string | null; metadata: unknown; createdAt: Date; entries?: Entry[] }

export class FakeLedgerDb {
  accounts: Acct[] = [];
  txs: LTx[] = [];
  entries: Entry[] = [];
  fees: { id: string; ledgerTxId: string; feeAmount: bigint; burn: bigint; holderRewards: bigint; ops: bigint; source: string }[] = [];
  private seq = 0;
  private id(p: string) {
    return `${p}_${String(++this.seq).padStart(6, '0')}`;
  }

  ledgerAccount = {
    findFirst: async ({ where }: { where: { type?: string; mode?: string; userId?: string | null } }) =>
      this.accounts.find((a) => (where.type === undefined || a.type === where.type) && (where.mode === undefined || a.mode === where.mode) && (where.userId === undefined || a.userId === where.userId)) ?? null,
    create: async ({ data }: { data: { type: string; mode?: string; userId?: string | null; allowNegative?: boolean } }) => {
      const a: Acct = { id: this.id('acct'), type: data.type, mode: data.mode ?? 'LIVE', userId: data.userId ?? null, balance: 0n, allowNegative: data.allowNegative ?? false, createdAt: new Date() };
      this.accounts.push(a);
      return a;
    },
    update: async ({ where, data }: { where: { id: string }; data: { balance: { increment: bigint } } }) => {
      const a = this.accounts.find((x) => x.id === where.id)!;
      a.balance += data.balance.increment;
      return a;
    },
  };

  ledgerTransaction = {
    findUnique: async ({ where }: { where: { idempotencyKey: string } }) => {
      const t = this.txs.find((x) => x.idempotencyKey === where.idempotencyKey);
      return t ? { ...t, entries: this.entries.filter((e) => e.transactionId === t.id) } : null;
    },
    create: async ({ data }: { data: { type: string; mode: string; idempotencyKey: string | null; metadata?: unknown; entries: { create: { accountId: string; amount: bigint; direction: 'DEBIT' | 'CREDIT' }[] } } }) => {
      if (data.idempotencyKey && this.txs.some((t) => t.idempotencyKey === data.idempotencyKey)) throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
      const t: LTx = { id: this.id('ltx'), type: data.type, mode: data.mode, idempotencyKey: data.idempotencyKey, metadata: data.metadata ?? null, createdAt: new Date() };
      this.txs.push(t);
      const es = data.entries.create.map((e) => ({ id: this.id('ent'), transactionId: t.id, accountId: e.accountId, amount: e.amount, direction: e.direction, createdAt: new Date() }));
      this.entries.push(...es);
      return { ...t, entries: es };
    },
  };

  feeDistribution = {
    findFirst: async ({ where }: { where: { ledgerTxId: string } }) => this.fees.find((f) => f.ledgerTxId === where.ledgerTxId) ?? null,
    create: async ({ data }: { data: { ledgerTxId: string; feeAmount: bigint; burn: bigint; holderRewards: bigint; ops: bigint; source: string } }) => {
      const f = { id: this.id('fee'), ...data };
      this.fees.push(f);
      return f;
    },
  };

  async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
    const sql = strings.join('?');
    if (sql.includes('pg_advisory_xact_lock')) return [{ ok: 1 }];
    if (sql.includes('FOR UPDATE') && sql.includes('"LedgerAccount"')) {
      const joined = values[0] as { values: string[] };
      const ids = joined.values;
      return this.accounts.filter((a) => ids.includes(a.id)).sort((a, b) => (a.id < b.id ? -1 : 1)).map((a) => ({ id: a.id, balance: a.balance, allowNegative: a.allowNegative, mode: a.mode, type: a.type }));
    }
    throw new Error(`FakeLedgerDb: unsupported raw query: ${sql}`);
  }

  /** sum(debits) - sum(credits) across all entries: must be 0. */
  imbalance(): bigint {
    return this.entries.reduce((s, e) => s + (e.direction === 'DEBIT' ? e.amount : -e.amount), 0n);
  }
  /** cached balance vs entries */
  derived(accountId: string): bigint {
    return this.entries.filter((e) => e.accountId === accountId).reduce((s, e) => s + (e.direction === 'CREDIT' ? e.amount : -e.amount), 0n);
  }
  get tx(): Tx {
    return this as unknown as Tx;
  }
}
