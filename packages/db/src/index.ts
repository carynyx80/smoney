import { PrismaClient } from '@prisma/client';
export * from '@prisma/client';

const g = globalThis as unknown as { __smoneyPrisma?: PrismaClient };
export const prisma: PrismaClient = g.__smoneyPrisma ?? new PrismaClient({ log: ['warn', 'error'] });
if (process.env.NODE_ENV !== 'production') g.__smoneyPrisma = prisma;
export * from './mode';
