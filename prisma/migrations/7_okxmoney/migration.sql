-- Rebrand to Okxmoney. Renames keep every row; nothing is rewritten or dropped.
ALTER TYPE "Platform" RENAME VALUE 'smoney' TO 'okxmoney';
ALTER TABLE "OnRampOrder" RENAME COLUMN "smoneySpread" TO "okxmoneySpread";
