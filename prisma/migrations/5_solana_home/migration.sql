-- Solana is the home chain: new burn records default to it.
ALTER TABLE "BurnRecord" ALTER COLUMN "chain" SET DEFAULT 'solana';
