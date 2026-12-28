import { PrismaClient } from '@prisma/client';
export * from '@prisma/client';

const g = globalThis as unknown as { __okxmoneyPrisma?: PrismaClient };
export const prisma: PrismaClient = g.__okxmoneyPrisma ?? new PrismaClient({ log: ['warn', 'error'] });
if (process.env.NODE_ENV !== 'production') g.__okxmoneyPrisma = prisma;
export * from './mode';
