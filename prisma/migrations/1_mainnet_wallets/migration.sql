-- AlterEnum
ALTER TYPE "LedgerAccountType" ADD VALUE 'CHAIN_WITHDRAWALS';

-- CreateEnum
CREATE TYPE "WithdrawalStatus" AS ENUM ('PENDING', 'BROADCAST', 'SENT', 'FAILED');

-- CreateTable
CREATE TABLE "ChainWithdrawal" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "network" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "toAddress" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "fee" BIGINT NOT NULL DEFAULT 0,
    "status" "WithdrawalStatus" NOT NULL DEFAULT 'PENDING',
    "txHash" TEXT,
    "signedTx" TEXT,
    "failureReason" TEXT,
    "ledgerTxId" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChainWithdrawal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemSetting" (
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SystemSetting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "ChainWithdrawal_status_idx" ON "ChainWithdrawal"("status");

-- CreateIndex
CREATE INDEX "ChainWithdrawal_userId_createdAt_idx" ON "ChainWithdrawal"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "ChainWithdrawal" ADD CONSTRAINT "ChainWithdrawal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
